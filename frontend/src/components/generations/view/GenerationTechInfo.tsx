import { useNavigate } from 'react-router-dom';
import { TASKS_PATH } from '../../../config/routes';
import { ActionButton, MetaList, type MetaItem } from '../../ui';
import {
  ATTEMPT_STATUS_META,
  formatDateTime,
  isPlaywrightDiff,
  isPlaywrightNativeIntent,
  type ApprovedNative,
  type GenerationAttempt,
  type GenerationDetail,
} from '../generationUtils';
import { SymbolLink, type InspectSymbol } from './SymbolLink';

/** 授权生成时确认的内容，之后不能修改。参数值可能含业务数据，只显示名称或个数。 */
function ApprovedIntent({
  detail,
  native,
  onInspectSymbol,
}: {
  detail: GenerationDetail;
  native: ApprovedNative;
  onInspectSymbol?: InspectSymbol;
}) {
  const { intent } = native;
  const symbol = (label: string, sid: string | null | undefined): MetaItem => ({
    label,
    value: sid ? <SymbolLink detail={detail} sid={sid} onInspect={onInspectSymbol} /> : null,
  });
  const items: MetaItem[] = isPlaywrightNativeIntent(intent)
    ? [
        symbol('测试入口', intent.entry),
        symbol('页面夹具', intent.fixture),
        symbol('页面对象', intent.page),
        symbol('组件字段', intent.field),
        symbol('页面组件', intent.component),
        symbol('页面操作', intent.method),
        symbol('测试数据夹具', intent.data_fixture),
        symbol('数据清理方法', intent.track),
        symbol('关联的已有测试', intent.regression),
        { label: '预期结果', value: String(intent.expected), mono: true },
        { label: '操作参数', value: `位置参数数：${intent.arguments.length}` },
        { label: '数据清理', value: intent.track ? '写入数据，跟踪并清理' : '只读场景' },
      ]
    : [
        symbol('测试夹具', intent.fixture),
        symbol('接口客户端', intent.client),
        symbol('调用方法', intent.method),
        symbol('结果检查方法', intent.assertion),
        symbol('关联的已有测试', intent.regression),
        {
          label: '调用方式',
          value: intent.receiver === 'fixture' ? '直接使用测试夹具' : '用客户端包装测试夹具',
        },
        { label: '参数名', value: Object.keys(intent.arguments).join('、') || '无', mono: true },
        { label: '预期状态码', value: `HTTP ${intent.expected_status}` },
      ];
  return (
    <section
      className="gv-section"
      aria-label="已授权的生成内容"
      data-testid={isPlaywrightNativeIntent(intent) ? 'frozen-playwright-intent' : 'frozen-pytest-intent'}
    >
      <h3>已授权的生成内容</h3>
      <MetaList
        dense
        items={[...items, { label: '已锁定的依赖', value: `${Object.keys(native.hashes).length} 项` }]}
      />
    </section>
  );
}

/** 「生成任务技术信息」：版本、内部状态、校验值与授权内容 */
export function GenerationTechInfo({
  detail,
  attempt,
  repoName,
  readOnly,
  onInspectSymbol,
}: {
  detail: GenerationDetail;
  attempt: GenerationAttempt | null;
  repoName?: string;
  readOnly: boolean;
  onInspectSymbol?: InspectSymbol;
}) {
  const navigate = useNavigate();
  const { request, approval } = detail;
  const { native } = approval.evidence;
  const evidence = attempt?.evidence;
  return (
    <div className="gv-sections">
      <div className="gv-section">
        <MetaList
          dense
          items={[
            { label: '仓库', value: repoName ?? `#${detail.repository_id}`, mono: true },
            { label: '测试目录', value: request.root, mono: true },
            { label: '测试框架', value: request.framework, mono: true },
            { label: '目标文件', value: request.target_path, mono: true },
            { label: '知识版本提交', value: request.commit_sha, mono: true },
            { label: '知识版本 ID', value: detail.snapshot_id, mono: true },
            { label: '场景版本', value: `v${approval.version}`, mono: true },
            {
              label: '内部状态',
              value: attempt ? `${ATTEMPT_STATUS_META[attempt.status].label}（${attempt.status}）` : null,
              mono: true,
            },
            {
              label: 'Runner 租约至',
              value: attempt?.expires_at ? formatDateTime(attempt.expires_at) : null,
              mono: true,
            },
            { label: '候选代码 SHA-256', value: evidence?.candidate_sha256, mono: true },
            { label: 'CI 制品 SHA-256', value: evidence?.artifact_sha256, mono: true },
            {
              label: '授权内容 SHA-256',
              value: isPlaywrightDiff(evidence?.diff) ? evidence.diff.intent_sha256 : null,
              mono: true,
            },
          ]}
        />
      </div>
      {native ? (
        <ApprovedIntent detail={detail} native={native} onInspectSymbol={onInspectSymbol} />
      ) : null}
      {request.framework === 'playwright' && !readOnly ? (
        <div className="gv-section">
          <div>
            <ActionButton size="small" onClick={() => navigate(TASKS_PATH)}>
              修复已有脚本
            </ActionButton>
          </div>
        </div>
      ) : null}
    </div>
  );
}
