import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { readFile, mkdtemp, rm } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { extname, join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';

const root = resolve(process.argv[2] || fileURLToPath(new URL('..', import.meta.url)));
const menu = ['/services', '/pricing', '/works', '/faq', '/partner', '/news/', '/blog/'];
const details = '/news/2026-year-end-holidays/';
const header = 'header.sg-unified-header';
const publication = '2026-12-09';
let browserClock = Date.parse('2026-12-15T23:59:00+09:00');
const mime = {
    '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8',
    '.js': 'text/javascript; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png',
    '.webp': 'image/webp', '.jpg': 'image/jpeg', '.woff2': 'font/woff2', '.mp4': 'video/mp4'
};
const server = createServer(async (request, response) => {
    if (request.method !== 'GET') { response.writeHead(405).end(); return; }
    try {
        const route = decodeURIComponent(new URL(request.url, 'http://127.0.0.1').pathname);
        const relative = route.endsWith('/') ? route + 'index.html' : extname(route) ? route : route + '.html';
        const file = resolve(root, '.' + relative);
        const type = mime[extname(file)];
        if (!file.startsWith(root + sep) || !type) { response.writeHead(404).end(); return; }
        let bytes = await readFile(file);
        if (route === '/blog/posts.js') {
            // A published fixture makes the badge test independent of editorial dates.
            bytes = Buffer.from(`
                window.SPACEGLEAM_BLOG_POSTS = [{
                    slug:'header-test-fixture', title:'Header test fixture', category:'Development',
                    date:'${publication}', publishAt:'${publication}T00:00:00+09:00',
                    status:'published', url:'/blog/', description:'Test fixture', excerpt:'Test fixture'
                }];`);
        } else if (extname(file) === '.html') {
            const clock = `<script>{
                const RealDate = window.Date;
                window.Date = class FixedDate extends RealDate {
                    constructor(...args) { super(...(args.length ? args : [${browserClock}])); }
                    static now() { return ${browserClock}; }
                };
            }</script>`;
            bytes = Buffer.from(bytes.toString('utf8')
                .replace('<head>', '<head>' + clock)
                .replace(/data-latest-publication="\d{4}-\d{2}-\d{2}"/g, `data-latest-publication="${publication}"`));
        }
        response.writeHead(200, { 'Content-Type': type, 'Cache-Control': 'no-store' }).end(bytes);
    } catch {
        response.writeHead(404).end();
    }
});
await new Promise((done) => server.listen(0, '127.0.0.1', done));
const origin = `http://127.0.0.1:${server.address().port}`;
const browserPath = process.env.HEADER_TEST_BROWSER ||
    (process.platform === 'win32'
        ? 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'
        : 'google-chrome');
const profile = await mkdtemp(join(tmpdir(), 'spacegleam-header-test-'));
const browser = spawn(browserPath, [
    '--headless=new', '--disable-gpu', '--no-first-run', '--no-proxy-server',
    '--disable-background-networking', '--remote-debugging-port=0',
    `--user-data-dir=${profile}`, 'about:blank'
], { windowsHide: true, stdio: ['ignore', 'ignore', 'pipe'] });

let socket;
try {
    const port = await new Promise((done, reject) => {
        let startupLog = '';
        const timeout = setTimeout(() => reject(new Error(`Chromium did not start:\n${startupLog}`)), 15000);
        browser.on('error', (error) => { clearTimeout(timeout); reject(error); });
        browser.once('exit', (code) => {
            clearTimeout(timeout);
            reject(new Error(`Chromium exited before reporting its debugging port (${code}):\n${startupLog}`));
        });
        browser.stderr.on('data', (data) => {
            startupLog = (startupLog + data).slice(-2000);
            const port = startupLog.match(/DevTools listening on ws:\/\/127\.0\.0\.1:(\d+)/)?.[1];
            if (port) { clearTimeout(timeout); done(port); }
        });
    });
    const targets = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
    const target = targets.find(({ type }) => type === 'page');
    socket = new WebSocket(target.webSocketDebuggerUrl);
    await new Promise((done, reject) => { socket.onopen = done; socket.onerror = reject; });
    const pending = new Map();
    let nextId = 0;
    socket.onmessage = ({ data }) => {
        const reply = JSON.parse(data);
        const request = pending.get(reply.id);
        if (!request) return;
        pending.delete(reply.id);
        clearTimeout(request.timeout);
        if (reply.error) request.reject(new Error(reply.error.message)); else request.done(reply.result);
    };
    const call = (method, params = {}) => new Promise((done, reject) => {
        const id = ++nextId;
        const timeout = setTimeout(() => {
            pending.delete(id);
            reject(new Error(`Browser command timed out: ${method}`));
        }, 15000);
        pending.set(id, { done, reject, timeout });
        socket.send(JSON.stringify({ id, method, params }));
    });
    const evaluate = async (expression) => {
        const { result, exceptionDetails } = await call('Runtime.evaluate', { expression, returnByValue: true });
        if (exceptionDetails) throw new Error(exceptionDetails.text);
        return result.value;
    };
    const wait = async (expression, failure) => {
        for (let attempt = 0; attempt < 70; attempt++) {
            try { if (await evaluate(expression)) return; } catch { /* Document may be navigating. */ }
            await delay(100);
        }
        const currentUrl = await evaluate('location.href').catch(() => '(navigating)');
        assert.fail(`${failure}; browser URL: ${currentUrl}`);
    };
    await call('Network.enable');
    await call('Network.setBlockedURLs', { urls: ['https://*'] });
    const badges = `[...document.querySelectorAll('${header} .publication-new')]
        .filter(badge => badge.getBoundingClientRect().width > 0 && getComputedStyle(badge).visibility === 'visible')
        .map(badge => badge.parentElement.dataset.publicationChannel).sort()`;
    const waitForPage = (route) => wait(`location.pathname === ${JSON.stringify(route)} &&
        document.readyState === 'complete' && !!document.querySelector('${header}') &&
        JSON.stringify([...document.querySelectorAll('${header} .nav-list > li:not(.sg-mobile-contact) > a')]
            .map(a => a.getAttribute('href'))) === ${JSON.stringify(JSON.stringify(menu))}`,
    `Shared header or menu order changed at ${route}`);
    const assertNew = (route) => wait(`JSON.stringify(${badges}) === '["blog","news"]'`,
        `Visible NEW badges missing at ${route}`);
    const click = async (selector) => {
        const point = await evaluate(`(() => {
            const target = document.querySelector(${JSON.stringify(selector)});
            if (!target) return null;
                target.scrollIntoView({ block: 'center', behavior: 'instant' });
            const { x, y, width, height } = target.getBoundingClientRect();
            const center = { x: x + width / 2, y: y + height / 2 };
            return width && height && target.contains(document.elementFromPoint(center.x, center.y)) ? center : null;
        })()`);
        assert.ok(point, `Control is missing, hidden, or blocked: ${selector}`);
        for (const type of ['mousePressed', 'mouseReleased']) {
            await call('Input.dispatchMouseEvent', { type, ...point, button: 'left', clickCount: 1 });
        }
    };
    const openMenu = async () => {
        await click(`${header} .nav-toggle`);
        await wait(`document.querySelector('${header} .nav-toggle')?.getAttribute('aria-expanded') === 'true'`,
            'Mobile menu failed to open');
    };
    const assertContact = async (mobile, route) => {
        const selector = mobile ? `${header} .sg-mobile-contact a` : `${header} .header-cta`;
        await wait(`(() => {
            const target = document.querySelector(${JSON.stringify(selector)});
            if (!target || !/^(?:\\/contact(?:\\?|$)|#contact$)/.test(target.getAttribute('href'))) return false;
            const firstLink = document.querySelector('${header} nav a');
            const { x, y, width, height } = target.getBoundingClientRect();
            return width > 0 && height > 0 &&
                target.contains(document.elementFromPoint(x + width / 2, y + height / 2)) &&
                getComputedStyle(firstLink).fontFamily.includes('Inter') &&
                getComputedStyle(firstLink).fontFamily.includes('Noto Sans JP');
        })()`, `Contact button or header font regressed at ${route}`);
    };
    for (const width of [1440, 390]) {
        const mobile = width < 1101;
        await call('Emulation.setDeviceMetricsOverride', { width, height: 900, mobile, deviceScaleFactor: 1 });
        await call('Page.navigate', { url: origin + '/' });
        await waitForPage('/');
        for (const route of menu) {
            if (mobile) await openMenu();
            const from = await evaluate('location.pathname');
            await assertNew(from);
            await assertContact(mobile, from);
            await click(`${header} .nav a[href="${route}"]`);
            await waitForPage(route);
            if (!mobile) await assertNew(route);
            console.log(`${width}px: clicked ${route}; menu preserved`);
        }
        if (mobile) await openMenu();
        await assertNew('/blog/');
        await assertContact(mobile, '/blog/');
        await click(mobile ? `${header} .sg-mobile-contact a` : `${header} .header-cta`);
        await waitForPage('/contact');
        if (mobile) await openMenu();
        await assertNew('/contact');
        await assertContact(mobile, '/contact');
        await click(`${header} .nav a[href="/news/"]`);
        await waitForPage('/news/');
        await click(`main a[href="${details}"]`);
        await waitForPage(details);
        if (mobile) await openMenu();
        await assertNew(details);
        await assertContact(mobile, details);
    }
    browserClock = Date.parse('2026-12-16T00:00:00+09:00');
    await call('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, mobile: false, deviceScaleFactor: 1 });
    await call('Page.navigate', { url: origin + '/partner' });
    await waitForPage('/partner');
    await wait(`document.readyState === 'complete' && !!window.SPACEGLEAM_BLOG_POSTS?.find(post => post.slug === 'header-test-fixture')`,
        'Badge test data did not load');
    const expiry = await evaluate(`({
        now: new Date().toISOString(),
        badges: [...document.querySelectorAll('${header} .publication-new')].map(badge => badge.parentElement.dataset.latestPublication)
    })`);
    assert.deepEqual(expiry.badges, [], `NEW badges must expire on the eighth day; browser time: ${expiry.now}`);
    console.log('Desktop and mobile header regression check passed.');
} finally {
    socket?.close();
    browser.kill();
    server.closeAllConnections();
    server.close();
    await rm(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
}
