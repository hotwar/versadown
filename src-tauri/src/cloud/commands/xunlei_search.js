(args => {
  if (window !== window.top || location.origin !== "https://pan.xunlei.com") return { pending: true };
  let el = document.querySelector(".search-input input");
  while (el && !el.__vue__?.$store) el = el.parentElement;
  const store = el?.__vue__?.$store;
  const user = store?.state?.users?.curUser?.userId;
  if (!user || String(user) === "0") return { pending: true };
  if (String(user) !== args.owner) return { mismatch: true };
  if (!store._actions?.["drive/searchFiles"]) return { failed: true };

  // One isolated window per page. Polling must never issue a second search.
  if (!window.__vdNamePage) {
    window.__vdNamePage = { pending: true };
    Promise.resolve().then(() => store.dispatch("drive/searchFiles", {
      keyword: args.keyword, limit: 20, space: "*", user_id: user,
      parent_id: "", page_token: args.cursor,
    })).then(data => {
      if (!Array.isArray(data?.files)) throw new Error();
      window.__vdNamePage = {
        files: data.files.filter(f => !f.trashed && !f.space)
          .map(({id, kind, name, parent_id, size, modified_time, modified_at}) =>
            ({id, kind, name, parent_id, size, modified_time, modified_at})),
        next_page_token: data.next_page_token ?? "",
      };
    }).catch(() => { window.__vdNamePage = { failed: true }; });
  }
  return window.__vdNamePage;
})
