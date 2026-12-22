import { parseRepairVerify, type AttemptInfo, type ParsedRepairScope } from '../repairUtils';
import { MetaList } from '../ui';

function Outcome({ ok, yes, no }: { ok: boolean | null; yes: string; no: string }) {
  if (ok === null) return <span className="muted">没有记录</span>;
  return <span className={ok ? undefined : 'bad'}>{ok ? yes : no}</span>;
}

/** 没有明细时，按记录状态说明原因；已放弃的记录由上方的说明解释，不再重复 */
const NO_DETAIL_TEXT: Record<AttemptInfo['status'], string | null> = {
  proposed: 'CI 还没有返回验证结果。',
  abandoned: null,
  verify_failed: '验证没有通过，CI 没有上传明细。请在仓库 CI 的日志中查看原因。',
  verified: 'CI 没有上传验证明细。',
  pr_opened: 'CI 没有上传验证明细。',
};

export function RepairVerification({
  attempt,
  scope,
}: {
  attempt: AttemptInfo;
  scope: ParsedRepairScope | null;
}) {
  const verify = parseRepairVerify(attempt.verify);
  const { passed, filePassed, invariant, covered, clean } = verify;
  const hasDetail = [passed, filePassed, invariant, covered, clean].some((item) => item !== null);
  const emptyText = NO_DETAIL_TEXT[attempt.status];
  if (!hasDetail && emptyText === null) return null;

  const required = scope?.kind === 'scoped' ? scope.instances : null;
  const complete =
    required !== null &&
    covered !== null &&
    covered.length === required.length &&
    required.every((id) => covered.includes(id));
  const coverage = `${covered?.length ?? 0} / ${required?.length ?? 0}`;

  return (
    <div className="rpr-section">
      <h5 className="rpr-section-title">验证结果</h5>
      {hasDetail ? (
        <MetaList
          dense
          columns={3}
          items={[
            {
              label: '连续通过',
              value:
                passed === null ? (
                  <span className="muted">没有记录</span>
                ) : (
                  <span className={passed < 3 ? 'bad' : undefined}>{passed} / 3 次</span>
                ),
            },
            {
              label: '同文件的其他用例',
              // 目标用例或同批的其他修复没有通过时，CI 不再执行这一步，但同样上报 false
              value: <Outcome ok={filePassed} yes="通过" no="没有执行或未通过" />,
            },
            {
              label: '断言与测试数据',
              value: <Outcome ok={invariant} yes="未改动" no="被改动" />,
            },
            {
              label: '受影响用例的执行情况',
              hidden: required === null,
              value: (
                <Outcome ok={complete} yes={`${coverage} 完整`} no={`${coverage}，有用例没有执行`} />
              ),
            },
            {
              label: '数据清理',
              hidden: required === null,
              value: (
                <Outcome
                  ok={clean === true && verify.cleanupSha256 !== null}
                  yes="清理已验证"
                  no="没有确认数据已清理"
                />
              ),
            },
          ]}
        />
      ) : (
        <p className="ds-hint">{emptyText}</p>
      )}
    </div>
  );
}
