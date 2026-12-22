import { Modal } from 'antd';
import { TEST_TYPE_LABEL } from '../../scenarios/scenarioUtils';
import { ActionButton, MetaList, TechDetails } from '../../ui';
import type { GenerationDetail } from '../generationUtils';

/** 创建 Draft PR 前的确认：会发生什么、写入哪个文件 */
export function PublishConfirmModal({
  detail,
  repoName,
  open,
  publishing,
  onCancel,
  onConfirm,
}: {
  detail: GenerationDetail;
  repoName?: string;
  open: boolean;
  publishing: boolean;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  const { request, approval, attempts } = detail;
  const evidence = attempts[attempts.length - 1]?.evidence;
  return (
    <Modal
      title="确认申请创建 Draft PR"
      open={open}
      width={540}
      footer={null}
      destroyOnHidden
      onCancel={() => !publishing && onCancel()}
    >
      <div className="cx-app ds-portal">
        <div>
          <div className="ds-issue-title">仅创建 Draft PR，不会自动合并</div>
          <p className="ds-hint">
            仓库 CI 会在新分支创建 Draft PR。人工合并并在默认分支执行过后，才计入正式回归用例。
          </p>
        </div>

        <MetaList
          columns={1}
          items={[
            { label: '仓库', value: repoName ?? `#${detail.repository_id}` },
            { label: '测试类型', value: TEST_TYPE_LABEL[request.framework] },
            { label: '新增文件', value: request.target_path },
          ]}
        />
        <TechDetails>
          <MetaList
            dense
            columns={1}
            items={[
              { label: '测试框架', value: request.framework, mono: true },
              { label: '测试目录', value: request.root, mono: true },
              { label: '基线提交', value: request.commit_sha, mono: true },
              { label: '场景版本', value: `v${approval.version}`, mono: true },
              { label: '发布凭证权限', value: 'ci:publish', mono: true },
              { label: 'candidate_sha256', value: evidence?.candidate_sha256, mono: true },
              { label: 'artifact_sha256', value: evidence?.artifact_sha256, mono: true },
            ]}
          />
        </TechDetails>

        <div className="ds-actions">
          <ActionButton disabled={publishing} onClick={onCancel}>
            取消
          </ActionButton>
          <ActionButton
            variant="primary"
            loading={publishing}
            onClick={onConfirm}
            data-testid="confirm-draft-pr-btn"
          >
            确认申请创建 Draft PR
          </ActionButton>
        </div>
      </div>
    </Modal>
  );
}
