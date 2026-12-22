// Observational hook for disposable CI. Never export HTML, storage, user input or cookies.
test.afterEach(async ({page}, info) => {
  if (info.status !== "failed" && info.status !== "timedOut") return;
  const buttons = await page.locator("button:visible").evaluateAll(nodes =>
    nodes.filter(n => !n.hasAttribute("disabled")).map(n => {
      const copy = n.cloneNode(true) as HTMLElement;
      for (const el of [copy, ...copy.querySelectorAll("*")]) {
        for (const a of Array.from(el.attributes)) {
          if (a.name !== "aria-label") el.removeAttribute(a.name);
        }
      }
      copy.textContent = n.textContent?.trim() || "";
      return { text: n.textContent?.trim().slice(0, 80), name: n.getAttribute("aria-label"), html: copy.outerHTML };
    }));
  await info.attach("aitp-visible", {body: JSON.stringify(buttons), contentType:"application/json"});
});
