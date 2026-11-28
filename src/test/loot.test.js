const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

function loadCloudbotSandbox(overrides = {}) {
    const cloudbotCode = fs.readFileSync(path.join(__dirname, '..', 'public', 'cloudbot.js'), 'utf8');
    const sandbox = {
        console: { log: () => {}, warn: () => {}, error: () => {} },
        Date,
        Math,
        Number,
        Object,
        String,
        parseInt,
        parseFloat,
        isNaN,
        _streamSession: {
            UserSession: [],
            NewFollowers: []
        },
        fetch: async () => ({ json: async () => ({ success: true, rolled: false }) }),
        document: {
            querySelector: () => ({ innerText: '', innerHTML: '' }),
            getElementById: () => null
        },
        setTimeout: (fn) => fn(),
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

describe('Loot item display formatting (issue #165)', () => {
    const expectedItems = {
        potion: '🧪 Potion',
        shield: '🛡️ Shield',
        umbrella: '☔ Umbrella',
        'rain-stone': '🌧️ Rain Stone',
        'sun-stone': '☀️ Sun Stone',
        bomb: '💣 Bomb',
        shovel: '⛏️ Shovel'
    };

    test('formatLootItem formats all seven RPG loot items consistently', () => {
        const { formatLootItem, LOOT_ITEM_DISPLAY } = loadCloudbotSandbox();
        assert.equal(typeof formatLootItem, 'function');
        assert.deepEqual({ ...LOOT_ITEM_DISPLAY }, expectedItems);

        for (const [key, label] of Object.entries(expectedItems)) {
            assert.equal(formatLootItem(key), label);
        }
    });

    test('formatLootItem safely falls back for unknown, prototype, or missing item keys', () => {
        const { formatLootItem } = loadCloudbotSandbox();

        assert.equal(formatLootItem('mystery-orb'), 'mystery-orb');
        assert.equal(formatLootItem('toString'), 'toString');
        assert.equal(formatLootItem(undefined), 'item');
        assert.equal(formatLootItem(null), 'item');
        assert.equal(formatLootItem(''), 'item');
    });

    test('UserLanded announces umbrella, shovel, and unknown items without undefined', async () => {
        const itemsToTest = [
            { item: 'umbrella', expected: '@surlydev landed successfully and discovered a ☔ Umbrella!' },
            { item: 'shovel', expected: '@surlydev landed successfully and discovered a ⛏️ Shovel!' },
            { item: 'potion', expected: '@surlydev landed successfully and discovered a 🧪 Potion!' },
            { item: 'mystery-orb', expected: '@surlydev landed successfully and discovered a mystery-orb!' }
        ];

        for (const { item, expected } of itemsToTest) {
            const messages = [];
            const errors = [];
            const sandbox = loadCloudbotSandbox({
                console: { log: () => {}, warn: () => {}, error: (...args) => errors.push(args) },
                fetch: async (url) => {
                    if (url === '/api/loot/add-drop-item') {
                        return { json: async () => ({ success: true, rolled: true, item }) };
                    }
                    return { json: async () => ({ success: true }) };
                },
                ComfyJS: { Say: (msg) => messages.push(msg) }
            });

            sandbox._streamSession.UserSession = [
                { user: 'surlydev', dropCount: 1, landedCount: 0, highScore: 0, bestHighScore: 0 }
            ];

            sandbox.UserLanded('surlydev', 95.5);
            // Allow chained fetch -> res.json() -> setTimeout microtasks to settle
            await new Promise(resolve => setTimeout(resolve, 10));

            assert.deepEqual(errors, []);
            assert.deepEqual(messages, [expected]);
            assert.equal(messages[0].includes('undefined'), false);
        }
    });

    test('index.html uses shared formatLootItem instead of duplicated emojiMap literals', () => {
        const indexHtml = fs.readFileSync(path.join(__dirname, '..', 'public', 'index.html'), 'utf8');
        const cloudbotJs = fs.readFileSync(path.join(__dirname, '..', 'public', 'cloudbot.js'), 'utf8');

        assert.equal(indexHtml.includes('emojiMap'), false, 'index.html should not define local emojiMap');
        assert.equal(cloudbotJs.includes('emojiMap'), false, 'cloudbot.js should not define local emojiMap');
        assert.ok(indexHtml.includes('formatLootItem(data.item)'), '!search should use formatLootItem');
        assert.ok(indexHtml.includes('formatLootItem(item)'), '!bag should use formatLootItem');
        assert.ok(indexHtml.includes('formatLootItem(matchedItem)'), '!use should use formatLootItem');
    });
});
