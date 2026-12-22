"""Reviewed replacements apply only in disposable Actions worktrees."""

from dataclasses import dataclass


@dataclass(frozen=True)
class Case:
    page: str
    helper: str
    action: str
    scope: str
    original: str
    labels: tuple
    broken: tuple
    disabled: tuple
    suite: str


CASES = {
    "post": Case(
        "components/ComposerModal",
        "components/composer.modal",
        "ComposerModal.submit",
        "this.dialog",
        "disabled={submitting}",
        ("发布动态内容", "确认发布", "提交动态"),
        ("api.createPost(form)", 'api.createPost({...form, tags: ""})'),
        ("disabled={submitting}", "disabled={true}"),
        "post-flow",
    ),
    "comment": Case(
        "pages/PostDetailPage",
        "pages/post-detail.page",
        "PostDetailPage.addComment",
        "this.page",
        "disabled={commentSubmitting}",
        ("提交评论", "发布评论", "发送评论"),
        ('      setContent("");', "      setContent(submittedContent);"),
        ("disabled={commentSubmitting}", "disabled={true}"),
        "post-flow",
    ),
    "follow": Case(
        "pages/ProfilePage",
        "pages/profile.page",
        "ProfilePage.follow",
        "profile",
        'aria-label={`${followed ? "取消关注" : "关注"} ${profileName}`}',
        ("订阅开发者", "添加关注", "立即关注"),
        ("setFollowed(nextFollowed);", "setFollowed(false);"),
        ("disabled={followSubmitting}", "disabled={true}"),
        "social-flow",
    ),
    "notify": Case(
        "pages/NotificationsPage",
        "pages/notifications.page",
        "NotificationsPage.markRead",
        "item",
        "onClick={() => markRead(item.id)}",
        ("设为已读", "标为已读", "确认已读"),
        ("item.id === id ?", "item.id !== id ?"),
        (
            "onClick={() => markRead(item.id)}",
            "disabled onClick={() => markRead(item.id)}",
        ),
        "social-flow",
    ),
}


def variants(c):
    yield "state", c.broken
    yield "disabled", c.disabled
    for i, label in enumerate(c.labels):
        attr = f'aria-label="{label}" {c.original}'
        if c.scope == "profile":
            attr = 'aria-label={followed ? `取消关注 ${profileName}` : "' + label + '"}'
        yield f"drift{i}", (c.original, attr)
