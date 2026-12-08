(() => {
    const links = document.querySelectorAll('header .nav a[data-latest-publication], header .nav a[data-publication-channel]');
    if (!links.length) return;

    const day = 86400000;
    const formatter = new Intl.DateTimeFormat('en-CA', {
        timeZone: 'Asia/Tokyo', year: 'numeric', month: '2-digit', day: '2-digit'
    });

    function updateBadges() {
        const today = Date.parse(formatter.format(new Date()) + 'T00:00:00Z');
        const eligiblePosts = (window.SPACEGLEAM_BLOG_POSTS || []).filter((post) =>
            post.status !== 'draft' && !post.localPreviewOnly &&
            (!post.publishAt || Date.parse(post.publishAt) <= Date.now()));
        const newestBlog = eligiblePosts.map((post) => post.date).sort().at(-1) || '';
        for (const link of links) {
            const latest = [link.dataset.latestPublication || '', newestBlog].sort().at(-1);
            const published = Date.parse(latest + 'T00:00:00Z');
            const age = today - published;
            const current = link.querySelector('.publication-new');
            if (age >= 0 && age < 7 * day) {
                if (current) continue;
                const badge = document.createElement('span');
                badge.className = 'publication-new';
                badge.textContent = 'NEW';
                link.append(badge);
            } else {
                current?.remove();
            }
        }
    }

    updateBadges();
    window.addEventListener('focus', updateBadges);
    window.setInterval(updateBadges, 60000);
})();
