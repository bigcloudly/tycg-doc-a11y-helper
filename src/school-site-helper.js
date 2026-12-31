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
    const keys = [...entry.searchParams.keys()];
    const phpKey = key => key.trim().split('[')[0].replace(/[\s.]/g, '_').toLowerCase();
    const uniqueOptional = name => {
      const matches = keys.filter(key => phpKey(key) === name);
      return matches.length === 0 || (matches.length === 1 && entry.searchParams.getAll(name).length === 1);
    };
    if (!uniqueOptional('page_id') || !uniqueOptional('department_id')) {
      throw new Error('公告網址不可包含重複或異常的 page_id／department_id 參數。');
    }
    if (!uniqueOptional('op') || !uniqueOptional('type')) {
      throw new Error('請填寫新增公告網址，不可使用既有公告的編輯網址。');
    }
    const single = (name, expected) => {
      const values = entry.searchParams.getAll(name);
      return values.length === 1 && values[0] === expected
        && keys.filter(key => phpKey(key) === name).length === 1;
    };
    if (entry.search.includes(';')
      || keys.some(key => key.includes('\0') || ['content_id', 'nsn'].includes(phpKey(key)))) {
      throw new Error('請填寫新增公告網址，不可使用既有公告的編輯網址。');
    }
    const school = /\/modules\/school\/index\.php$/.test(entry.pathname)
      && single('op', 'school_content_create') && single('type', 'news');
    const tadnews = /\/modules\/tadnews\/post\.php$/.test(entry.pathname) && (!entry.searchParams.has('op') || single('op', 'tad_news_form'));
    if (!school && !tadnews) throw new Error('請填寫新增公告網址，不可使用既有公告的編輯網址。');
    return { site, entry };
  }
  return { parseSchoolSiteUrl, parseAnnouncementEntryUrl };
})();
if (typeof module !== "undefined" && module.exports) module.exports = SchoolSiteHelper;
