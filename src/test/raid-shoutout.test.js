const { test, describe, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const vm = require('vm');
const express = require('express');

function loadCloudbotSandbox(overrides = {}) {
    const cloudbotCode = fs.readFileSync(path.join(__dirname, '..', 'public', 'cloudbot.js'), 'utf8');
    const sandbox = {
        console: { log: () => {}, warn: () => {}, error: () => {} },
        Date,
        Math,
        Number,
        Object,
        String,
        Promise,
        parseInt,
        parseFloat,
        isNaN,
        _streamSession: {
            UserSession: [],
            NewFollowers: [],
            Raiders: []
        },
        fetch: async () => ({ json: async () => ({}) }),
        document: {
            querySelector: () => ({ innerText: '', innerHTML: '' }),
            getElementById: () => null
        },
        setTimeout: (fn) => {
            fn();
            return 1;
        },
        clearTimeout: () => {},
        clean: () => {},
        cloud: () => {},
        playSound: () => {},
        displayAnnouncement: () => {},
        SaveToFile: () => {},
        ComfyJS: { Say: () => {} },
        ...overrides
    };
    vm.createContext(sandbox);
    vm.runInContext(cloudbotCode, sandbox);
    return sandbox;
}

describe('raid shoutout priority, cooldown, and deduplication (issue #167)', () => {
    let server;
    let base;
    let tmpDir;
    let db;
    let aiServer;
    let aiUrl;
    let lastAiSystemPrompt = '';
    let lastAiUserPrompt = '';
    let aiCallCount = 0;
    let failAi = false;
    let dungeon;
    let shoutoutState;
    let helixCalls = [];
    let fakeNow = 1_000_000;
    const ioDir = path.join(__dirname, '..', 'io');
    let ioFilesBefore;

    function stopServer(s) {
        if (!s) return Promise.resolve();
        s.closeAllConnections?.();
        return new Promise(resolve => s.close(() => resolve()));
    }

    const post = (url, body) => fetch(base + url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body)
    }).then(async r => ({ status: r.status, body: await r.json() }));

    before(async () => {
        ioFilesBefore = new Set(fs.existsSync(ioDir) ? fs.readdirSync(ioDir) : []);

        const aiApp = express();
        aiApp.use(express.json());
        aiApp.post('/chat/completions', (req, res) => {
            aiCallCount++;
            if (failAi) {
                return res.status(500).json({ error: 'AI service unavailable' });
            }
            const systemMsg = (req.body.messages || []).find(m => m.role === 'system');
            const userMsg = (req.body.messages || []).find(m => m.role === 'user');
            lastAiSystemPrompt = systemMsg ? systemMsg.content : '';
            lastAiUserPrompt = userMsg ? userMsg.content : '';
            res.json({
                choices: [{
                    message: {
                        content: `AI response: ${lastAiUserPrompt}`
                    }
                }]
            });
        });

        await new Promise(resolve => {
            aiServer = aiApp.listen(0, () => {
                aiUrl = `http://127.0.0.1:${aiServer.address().port}`;
                resolve();
            });
        });

        tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cloudbot-raid-test-'));
        process.env.CLOUDBOT_DB_PATH = path.join(tmpDir, 'cloudbot.db');
        process.env.CLOUDBOT_GENERATED_DIR = path.join(tmpDir, 'generated');
        delete process.env.CLIENT_ID;
        delete process.env.SECRET;

        db = require('../db');
        await db.initDb();
        await db.addCeebeeConnection('Mock AI', aiUrl, 'gpt-mock', 'key123', 1);

        const loaded = require('../index');
        dungeon = loaded.dungeon;
        shoutoutState = loaded.shoutoutState;
        await new Promise(resolve => {
            server = loaded.app.listen(0, () => {
                base = `http://127.0.0.1:${server.address().port}`;
                resolve();
            });
        });
    });

    beforeEach(async () => {
        // Ensure clean stream session and shoutout state for every test
        await post('/api/stream/stop', {}).catch(() => {});
        shoutoutState.reset();
        fakeNow = 1_000_000;
        shoutoutState.setClock(() => fakeNow);
        helixCalls = [];
        shoutoutState.setHelixShoutoutHandler(async (target) => {
            helixCalls.push({ target, at: fakeNow });
        });
        failAi = false;
        aiCallCount = 0;
        lastAiSystemPrompt = '';
        lastAiUserPrompt = '';
    });

    after(async () => {
        await post('/api/stream/stop', {}).catch(() => {});
        shoutoutState?.reset();
        dungeon?.stopRelay?.();
        await stopServer(server);
        await stopServer(aiServer);
        fs.rmSync(tmpDir, { recursive: true, force: true });
        for (const file of fs.readdirSync(ioDir)) {
            if (!ioFilesBefore.has(file) && file.endsWith('.md')) fs.rmSync(path.join(ioDir, file));
        }
    });

    test('POST /api/raid-event triggers raid shoutout for raider and starts global 2-minute cooldown', async () => {
        await post('/api/stream/start', { projectName: 'RaidTest' });

        const { status, body } = await post('/api/raid-event', { username: 'Bob', viewers: 18 });
        assert.equal(status, 200);
        assert.equal(body.shouldShoutout, true);
        assert.equal(body.username, 'bob');
        assert.equal(body.viewers, 18);
        assert.ok(body.shoutoutMessage.length > 0);
        assert.ok(lastAiSystemPrompt.includes('just raided the channel with a raid party of 18 viewers'));
        assert.deepEqual(helixCalls, [{ target: 'bob', at: fakeNow }]);
        assert.equal(shoutoutState.getCooldownMs(), 2 * 60 * 1000);
        assert.equal(shoutoutState.isOnCooldown(fakeNow + 119_999), true);
        assert.equal(shoutoutState.isOnCooldown(fakeNow + 120_000), false);
    });

    test('POST /api/raid-event rejects missing username with 400', async () => {
        const { status, body } = await post('/api/raid-event', { username: '   ', viewers: 5 });
        assert.equal(status, 400);
        assert.ok(body.error);
        assert.equal(helixCalls.length, 0);
    });

    test('POST /api/raid-event uses raid fallback message when AI fails and still calls Helix shoutout', async () => {
        await post('/api/stream/start', { projectName: 'RaidFallback' });
        failAi = true;

        const { status, body } = await post('/api/raid-event', { username: 'Bob', viewers: 12 });
        assert.equal(status, 200);
        assert.equal(body.shouldShoutout, true);
        assert.ok(body.shoutoutMessage.includes('@bob'));
        assert.ok(body.shoutoutMessage.includes('12'));
        assert.ok(body.shoutoutMessage.includes('https://www.twitch.tv/bob'));
        assert.deepEqual(helixCalls, [{ target: 'bob', at: fakeNow }]);
    });

    test('POST /api/raid-event works with no active stream session and still enforces cooldown', async () => {
        // No active session started
        const raid = await post('/api/raid-event', { username: 'OfflineRaider', viewers: 7 });
        assert.equal(raid.status, 200);
        assert.equal(raid.body.shouldShoutout, true);
        assert.equal(raid.body.username, 'offlineraider');
        assert.deepEqual(helixCalls, [{ target: 'offlineraider', at: fakeNow }]);
        assert.equal(shoutoutState.isOnCooldown(fakeNow + 30_000), true);

        // Start session 30s later; regular streamer messaging within remaining cooldown is suppressed
        fakeNow += 30_000;
        await post('/api/stream/start', { projectName: 'LateStart' });
        await db.setParticipantRegularStatus('early_billy', true);
        await db.setParticipantStreamerStatus('early_billy', true);

        const m1 = await post('/api/chat-event', { username: 'early_billy', text: 'hello!' });
        assert.equal(m1.body.shouldGreet, true);
        assert.equal(m1.body.shouldShoutout, false);

        const m2 = await post('/api/chat-event', { username: 'early_billy', text: 'nice raid!' });
        assert.equal(m2.body.shouldGreet, false);
        assert.equal(m2.body.shouldShoutout, false);
        assert.equal(helixCalls.length, 1);
    });

    test('raid prioritizes raider, preserves regular welcome greeting, suppresses during cooldown, and triggers once post-cooldown', async () => {
        await post('/api/stream/start', { projectName: 'RaidPriority' });
        await db.setParticipantRegularStatus('billy', true);
        await db.setParticipantStreamerStatus('billy', true);

        // 1. Bob raids
        const raid = await post('/api/raid-event', { username: 'Bob', viewers: 25 });
        assert.equal(raid.status, 200);
        assert.equal(raid.body.shouldShoutout, true);
        assert.deepEqual(helixCalls, [{ target: 'bob', at: fakeNow }]);

        // 2. Billy sends 1st message right after raid -> gets welcome greeting, NOT shoutout
        fakeNow += 5_000;
        const msg1 = await post('/api/chat-event', { username: 'billy', text: 'Hey everyone!' });
        assert.equal(msg1.body.shouldGreet, true);
        assert.ok(msg1.body.greetingMessage.length > 0);
        assert.equal(msg1.body.shouldShoutout, false);
        assert.equal(helixCalls.length, 1);

        // 3. Billy sends 2nd message within the 2-minute cooldown -> shoutout suppressed
        fakeNow += 10_000;
        const msg2 = await post('/api/chat-event', { username: 'billy', text: 'Awesome raid Bob!' });
        assert.equal(msg2.body.shouldGreet, false);
        assert.equal(msg2.body.shouldShoutout, false);
        assert.equal(helixCalls.length, 1);

        // 4. Advance past 2-minute cooldown -> Billy's 3rd message triggers shoutout once
        fakeNow += 120_000;
        const msg3 = await post('/api/chat-event', { username: 'billy', text: 'Glad to be here!' });
        assert.equal(msg3.body.shouldGreet, false);
        assert.equal(msg3.body.shouldShoutout, true);
        assert.ok(msg3.body.shoutoutMessage.length > 0);
        assert.equal(helixCalls.length, 2);
        assert.equal(helixCalls[1].target, 'billy');

        // 5. Advance past cooldown again -> Billy's 4th message in same session does NOT shoutout again
        fakeNow += 180_000;
        const msg4 = await post('/api/chat-event', { username: 'billy', text: 'Still hanging out!' });
        assert.equal(msg4.body.shouldGreet, false);
        assert.equal(msg4.body.shouldShoutout, false);
        assert.equal(helixCalls.length, 2);
    });

    test('raider who is also a regular streamer does not receive a duplicate auto-shoutout later in the session', async () => {
        await post('/api/stream/start', { projectName: 'RaiderDedup' });
        await db.setParticipantRegularStatus('bob_regular', true);
        await db.setParticipantStreamerStatus('bob_regular', true);

        const raid = await post('/api/raid-event', { username: 'Bob_Regular', viewers: 15 });
        assert.equal(raid.body.shouldShoutout, true);
        assert.equal(helixCalls.length, 1);
        assert.equal(helixCalls[0].target, 'bob_regular');

        // Advance well past cooldown
        fakeNow += 180_000;

        // Bob's 1st chat message -> normal welcome greeting, no shoutout
        const m1 = await post('/api/chat-event', { username: 'bob_regular', text: 'Enjoy the raid!' });
        assert.equal(m1.body.shouldGreet, true);
        assert.equal(m1.body.shouldShoutout, false);

        // Bob's 2nd and 3rd chat messages -> no duplicate shoutout
        const m2 = await post('/api/chat-event', { username: 'bob_regular', text: 'How is the project going?' });
        assert.equal(m2.body.shouldShoutout, false);

        const m3 = await post('/api/chat-event', { username: 'bob_regular', text: 'Looks great!' });
        assert.equal(m3.body.shouldShoutout, false);

        assert.equal(helixCalls.length, 1);
    });

    test('POST /api/shoutout-demand enforces cooldown and prevents duplicate session auto-shoutouts', async () => {
        await post('/api/stream/start', { projectName: 'ManualShoutout' });
        await db.setParticipantRegularStatus('charlie', true);
        await db.setParticipantStreamerStatus('charlie', true);
        await db.setParticipantRegularStatus('dana', true);
        await db.setParticipantStreamerStatus('dana', true);

        const manual = await post('/api/shoutout-demand', { username: '@Charlie' });
        assert.equal(manual.status, 200);
        assert.equal(manual.body.effect.user, 'charlie');
        assert.deepEqual(helixCalls, [{ target: 'charlie', at: fakeNow }]);

        // Dana sends 2 messages during manual shoutout cooldown -> suppressed
        fakeNow += 15_000;
        const d1 = await post('/api/chat-event', { username: 'dana', text: 'hi' });
        assert.equal(d1.body.shouldGreet, true);
        assert.equal(d1.body.shouldShoutout, false);

        const d2 = await post('/api/chat-event', { username: 'dana', text: 'second msg' });
        assert.equal(d2.body.shouldShoutout, false);
        assert.equal(helixCalls.length, 1);

        // After cooldown, Charlie still does NOT get a duplicate auto-shoutout, while Dana DOES
        fakeNow += 120_000;
        await post('/api/chat-event', { username: 'charlie', text: 'msg 1' });
        const c2 = await post('/api/chat-event', { username: 'charlie', text: 'msg 2' });
        assert.equal(c2.body.shouldShoutout, false);

        const d3 = await post('/api/chat-event', { username: 'dana', text: 'third msg' });
        assert.equal(d3.body.shouldShoutout, true);
        assert.equal(helixCalls.length, 2);
        assert.equal(helixCalls[1].target, 'dana');
    });

    test('stopping and starting a new session clears per-session shouted-out tracking', async () => {
        const s1 = await post('/api/stream/start', { projectName: 'SessionOne' });
        const session1Id = s1.body.sessionId;
        await db.setParticipantRegularStatus('eve', true);
        await db.setParticipantStreamerStatus('eve', true);

        await post('/api/raid-event', { username: 'eve', viewers: 10 });
        assert.equal(shoutoutState.hasBeenShoutedOut(session1Id, 'eve'), true);

        // Stop session 1 -> clears per-session tracking
        await post('/api/stream/stop', {});
        assert.equal(shoutoutState.hasBeenShoutedOut(session1Id, 'eve'), false);

        // Advance past cooldown and start session 2
        fakeNow += 180_000;
        await post('/api/stream/start', { projectName: 'SessionTwo' });

        const e1 = await post('/api/chat-event', { username: 'eve', text: 'back for stream 2!' });
        assert.equal(e1.body.shouldGreet, true);
        assert.equal(e1.body.shouldShoutout, false);

        const e2 = await post('/api/chat-event', { username: 'eve', text: 'second message in stream 2!' });
        assert.equal(e2.body.shouldShoutout, true);
        assert.equal(helixCalls.length, 2);
        assert.equal(helixCalls[1].target, 'eve');
    });

    test('client handleRaidShoutout posts to /api/raid-event and displays shoutout overlay card and chat message', async () => {
        const spoken = [];
        const sounds = [];
        const fetchCalls = [];
        const cardClasses = new Set();
        const cardEl = {
            classList: {
                add: (c) => cardClasses.add(c),
                remove: (c) => cardClasses.delete(c)
            }
        };
        const avatarEl = { src: '' };
        const nameEl = { textContent: '' };
        let scheduledHide = null;

        const sandbox = loadCloudbotSandbox({
            CeebeeSay: (msg) => spoken.push(msg),
            setTimeout: (fn, ms) => {
                scheduledHide = { fn, ms };
                return 42;
            },
            document: {
                querySelector: () => ({ innerText: '', innerHTML: '' }),
                getElementById: (id) => {
                    if (id === 'streamerShoutoutCard') return cardEl;
                    if (id === 'streamerAvatar') return avatarEl;
                    if (id === 'streamerCardName') return nameEl;
                    return null;
                }
            },
            fetch: async (url, opts) => {
                fetchCalls.push({ url, body: JSON.parse(opts.body) });
                return {
                    json: async () => ({
                        shouldShoutout: true,
                        username: 'bob',
                        viewers: 30,
                        shoutoutMessage: 'Thanks @bob for raiding with 30 viewers!',
                        profileImageUrl: ''
                    })
                };
            }
        });
        sandbox.playSound = (name, file) => sounds.push({ name, file });

        await sandbox.handleRaidShoutout('Bob', 30);

        assert.deepEqual(fetchCalls, [{ url: '/api/raid-event', body: { username: 'bob', viewers: 30 } }]);
        assert.deepEqual(spoken, ['Thanks @bob for raiding with 30 viewers!']);
        assert.equal(sounds.length, 1);
        assert.equal(sounds[0].name, 'applause');
        assert.equal(nameEl.textContent, 'bob');
        assert.equal(avatarEl.src, '/public/medias/logo_behind-my-cloud.png');
        assert.equal(cardClasses.has('show'), true);
        assert.equal(scheduledHide.ms, 5000);
        scheduledHide.fn();
        assert.equal(cardClasses.has('show'), false);
    });

    test('index.html ComfyJS.onRaid triggers handleRaidShoutout while preserving LogRaid and playing the royal welcome', () => {
        const indexHtml = fs.readFileSync(path.join(__dirname, '..', 'public', 'index.html'), 'utf8');
        const raidMatch = indexHtml.match(/ComfyJS\.onRaid\s*=\s*\([^)]*\)\s*=>\s*\{[\s\S]*?\n\s*\}/);
        assert.ok(raidMatch, 'ComfyJS.onRaid handler should exist in index.html');
        const handlerBody = raidMatch[0];
        assert.ok(handlerBody.includes('LogRaid(user, viewers)'), 'ComfyJS.onRaid must preserve LogRaid');
        assert.ok(handlerBody.includes('handleRaidShoutout(user, viewers)'), 'ComfyJS.onRaid must trigger handleRaidShoutout');
        assert.ok(handlerBody.includes('triggerRaidCelebration(user, viewers)'), 'ComfyJS.onRaid must trigger the royal fireworks welcome');
        assert.ok(!handlerBody.includes('triggerThunderstorm'), 'raids no longer trigger the thunderstorm');
        assert.ok(indexHtml.includes('function triggerThunderstorm('), 'the thunderstorm effect stays available for other uses');
    });
});
