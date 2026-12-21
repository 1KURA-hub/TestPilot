# 接入 GitHub Actions

1. 把本目录内容（包括 .github）复制到演示仓库根目录。使用真实、独占的 AITP 靶场沙箱。
2. 仓库变量 AITP_TARGET_BASE 为完整沙箱根路径（如 https://example.org/target/s/沙箱ID），AITP_URL 为平台根地址，AITP_KIT_REPO 为托管 AITP 的 owner/repo，AITP_KIT_SHA 为经过审核的完整提交 SHA。私有工具仓库需提供只读 AITP_KIT_READ_TOKEN。
3. 配置 AITP_REPORT_TOKEN（ci:report）。仅对受信分支和受保护的 aitp-repair 环境配置 AITP_REPAIR_TOKEN（ci:repair）及 AITP_LLM_API_KEY。设置环境审核与分支限制，允许 Actions 创建 PR。未受信任的代码不得访问写权限或密钥。
4. 基线通过后打开 ui_v2，再触发测试。原测试保持失败，修复 PR 交给人工审核。fork 只跑测试，不上传证据或执行修复。

已有工程可复用 playwright.config.ts 与 tests/checkout.spec.ts 中的失败附件采集逻辑。请按自己的测试意图判断目标元素是否仍存在。缺少网络或目标证据时只报告，不修复。报告及附件可能包含隐私数据，使用专用测试数据。
