var SchoolSiteHelper = (() => {
  function parseSchoolSiteUrl(raw) {
    if (typeof raw !== 'string' || !raw.trim()) throw new Error('請先貼上自己的學校網站網址。');
    raw = raw.trim();
    let url;
    try {
      url = new URL(/^[a-z][a-z0-9+.-]*:/i.test(raw) ? raw : `https://${raw}`);
    } catch {
      throw new Error('請輸入 HTTPS 學校網址。');
    }
    if (url.protocol !== 'https:' || url.username || url.password) throw new Error('請輸入 HTTPS 學校網址。');
    url.search = '';
    url.hash = '';
    if (!url.pathname.endsWith('/')) url.pathname += '/';
    return url;
  }

  function parseAnnouncementEntryUrl(siteRaw, entryRaw) {
    const site = parseSchoolSiteUrl(siteRaw);
    if (typeof entryRaw !== 'string' || !entryRaw.trim()) throw new Error('請先登入自己的學校，複製新增公告完整網址並貼上。');
    let entry;
    try {
      entry = new URL(entryRaw.trim());
    } catch {
      throw new Error('公告網址必須與學校網站同一個 HTTPS 網域。');
    }
    if (entry.protocol !== 'https:' || entry.origin !== site.origin || entry.username || entry.password) throw new Error('公告網址必須與學校網站同一個 HTTPS 網域。');
    const school = /\/modules\/school\/index\.php$/.test(entry.pathname)
      && entry.searchParams.get('op') === 'school_content_create'
      && entry.searchParams.get('type') === 'news'
      && !entry.searchParams.get('content_id');
    const tadnews = /\/modules\/tadnews\/post\.php$/.test(entry.pathname)
      && !entry.searchParams.get('nsn');
    if (!school && !tadnews) throw new Error('請填寫新增公告網址，不可使用既有公告的編輯網址。');
    return { site, entry };
  }
  return { parseSchoolSiteUrl, parseAnnouncementEntryUrl };
})();
if (typeof module !== "undefined" && module.exports) module.exports = SchoolSiteHelper;
