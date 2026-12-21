// Playwright MCP 0.0.88 --init-page. Enforce read-only same-origin requests,
// including every subresource, without allowing the browser to follow redirects.
exports.default = async ({page}) => {
  const base = new URL(process.env.AITP_TARGET_BASE);
  const context = page.context();
  await context.routeWebSocket('**/*', ws => ws.close());
  await context.route('**/*', async route => {
    const request=route.request();
    const url=new URL(request.url());
    if(url.origin!==base.origin || !['GET','HEAD'].includes(request.method()) ||
       !url.pathname.startsWith(base.pathname.replace(/\/$/,'')+'/')) return route.abort();
    try {
      const response=await route.fetch({maxRedirects:0, timeout:8000});
      if(response.status()>=300 && response.status()<400) return route.abort();
      await route.fulfill({response});
    } catch { await route.abort(); }
  });
};
