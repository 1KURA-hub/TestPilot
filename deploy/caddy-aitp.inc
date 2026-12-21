# Inside the existing apex site. Leave the unqualified home page alone.
redir /aitp/ /aitp 302
@aitpLegacyHome {
    path /
    query aitp=1
}
redir @aitpLegacyHome /aitp 302
@aitpPaths path /aitp /api/v1/* /target /target/* /assets/* /artifacts/* /knowledge /cases /scenarios /scenarios/* /generations/* /regression /settings /runs /runs/* /build-groups /build-groups/* /r/*
reverse_proxy @aitpPaths 127.0.0.1:18780 {
    flush_interval -1
}
