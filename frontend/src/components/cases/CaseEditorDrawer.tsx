import { CheckOutlined, ExclamationCircleOutlined, SaveOutlined } from '@ant-design/icons';
import {
  Alert,
  App as AntdApp,
  Button,
  Col,
  Drawer,
  Empty,
  Form,
  Input,
  Row,
  Select,
  Skeleton,
  Space,
  Tabs,
  Typography,
} from 'antd';
import { useEffect, useState } from 'react';
import { apiClient, type ApiSchemas } from '../../api/client';
import {
  CASE_STATUS_META,
  CASE_TYPE_META,
  DOC_TYPE_META,
  extractBugId,
  needsRepair,
  PRIORITY_META,
  validateCaseSteps,
} from './caseConstants';
import { CaseDatasetsTab } from './CaseDatasetsTab';
import { CaseRevisionsTab } from './CaseRevisionsTab';
import { StepsEditor } from './StepsEditor';

type Case = ApiSchemas['Case'];
export type CaseEditorTab = 'edit' | 'revisions' | 'datasets';

export interface CaseEditorDrawerProps {
  caseId: number | null;
  open: boolean;
  initialTab?: CaseEditorTab;
  onClose: () => void;
  onSaved: (updated: Case) => void;
}

export function CaseEditorDrawer({
  caseId,
  open,
  initialTab = 'edit',
  onClose,
  onSaved,
}: CaseEditorDrawerProps) {
  const { message } = AntdApp.useApp();

  const [activeTab, setActiveTab] = useState<CaseEditorTab>(initialTab);
  const [detail, setDetail] = useState<Case | null>(null);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [stepsError, setStepsError] = useState<string | null>(null);

  const [title, setTitle] = useState('');
  const [priority, setPriority] = useState(1);
  const [tags, setTags] = useState<string[]>([]);
  const [note, setNote] = useState('');
  const [steps, setSteps] = useState<Case['steps']>([]);

  useEffect(() => {
    setActiveTab(initialTab);
  }, [initialTab, open, caseId]);

  useEffect(() => {
    if (!open || caseId === null) {
      return undefined;
    }

    let cancelled = false;
    setLoading(true);
    setDetail(null);
    setStepsError(null);

    void (async () => {
      try {
        const { data, response } = await apiClient.GET('/api/v1/cases/{id}', {
          params: { path: { id: caseId } },
        });
        if (!cancelled && response.ok && data) {
          setDetail(data);
          setTitle(data.title);
          setPriority(data.priority);
          setTags(data.tags);
          setNote('');
          setSteps(data.steps);
        }
      } finally {
        if (!cancelled) {
          setLoading(false);
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [open, caseId]);

  const handleSave = async () => {
    if (!detail) return;
    if (!title.trim()) {
      void message.error('用例标题不能为空');
      return;
    }
    if (stepsError) {
      void message.error(`步骤 JSON 校验失败：${stepsError}`);
      return;
    }
    const validationErr = validateCaseSteps(detail.case_type, steps);
    if (validationErr) {
      void message.error(`步骤校验失败：${validationErr}`);
      return;
    }

    setSaving(true);
    try {
      const { data, response } = await apiClient.PUT('/api/v1/cases/{id}', {
        params: { path: { id: detail.id } },
        body: {
          title: title.trim(),
          priority,
          tags,
          note: note.trim() ? note.trim() : null,
          steps,
        },
      });
      if (response.ok && data) {
        setDetail(data);
        setTitle(data.title);
        setPriority(data.priority);
        setTags(data.tags);
        setSteps(data.steps);
        setNote('');
        onSaved(data);
        void message.success(`已保存，版本更新至 v${data.version}`);
      }
    } finally {
      setSaving(false);
    }
  };

  const handleConfirmSingle = async () => {
    if (!detail) return;
    setConfirming(true);
    try {
      const { data, response } = await apiClient.POST('/api/v1/cases/confirm', {
        body: { case_ids: [detail.id] },
      });
      if (response.ok && data && data[0]) {
        setDetail(data[0]);
        onSaved(data[0]);
        void message.success(`用例 #${detail.id} 已确认入库`);
      }
    } finally {
      setConfirming(false);
    }
  };

  const flagged = detail ? needsRepair(detail) : false;

  const drawerTitle = detail ? (
    <Space size={8} wrap>
      <span>{detail.title}</span>
      <span className="pill-info font-mono tabular-nums">#{detail.id}</span>
      <span className="pill-indigo font-mono tabular-nums">v{detail.version}</span>
      <span className={CASE_TYPE_META[detail.case_type].pill}>
        {CASE_TYPE_META[detail.case_type].label}
      </span>
      <span className={CASE_STATUS_META[detail.status].pill}>
        {CASE_STATUS_META[detail.status].label}
      </span>
    </Space>
  ) : caseId !== null ? (
    `用例详情 · #${caseId}`
  ) : (
    '用例编辑'
  );

  return (
    <Drawer
      title={drawerTitle}
      width="min(1080px, 96vw)"
      open={open}
      onClose={onClose}
      extra={
        detail ? (
          <Space size={8} wrap>
            {detail.status === 'draft' && !flagged ? (
              <Button
                icon={<CheckOutlined />}
                loading={confirming}
                onClick={() => void handleConfirmSingle()}
              >
                确认入库
              </Button>
            ) : null}
            {activeTab === 'edit' ? (
              <Button
                type="primary"
                icon={<SaveOutlined />}
                loading={saving}
                disabled={Boolean(stepsError)}
                onClick={() => void handleSave()}
              >
                保存修改
              </Button>
            ) : null}
          </Space>
        ) : null
      }
    >
      {loading ? (
        <Skeleton active paragraph={{ rows: 10 }} />
      ) : !detail ? (
        <Empty description="暂无可编辑的用例数据" />
      ) : (
        <Tabs
          activeKey={activeTab}
          onChange={(key) => setActiveTab(key as CaseEditorTab)}
          items={[
            {
              key: 'edit',
              label: '用例编辑',
              children: (
                <Space direction="vertical" size={14} style={{ width: '100%' }}>
                  {flagged ? (
                    <Alert
                      type="warning"
                      showIcon
                      icon={<ExclamationCircleOutlined />}
                      message="该草稿存在待修正步骤"
                      description="服务端检测到原始 AI 输出未通过 DSL 校验（路径为 /__needs_revision__）。请修正步骤并保存后，再执行确认入库。"
                    />
                  ) : null}

                  <Row gutter={[16, 16]}>
                    <Col xs={24} lg={16}>
                      <Form layout="vertical">
                        <Row gutter={12}>
                          <Col xs={24} sm={16}>
                            <Form.Item label="标题 (title)" required style={{ marginBottom: 12 }}>
                              <Input
                                value={title}
                                onChange={(e) => setTitle(e.target.value)}
                              />
                            </Form.Item>
                          </Col>
                          <Col xs={24} sm={8}>
                            <Form.Item label="优先级 (priority)" required style={{ marginBottom: 12 }}>
                              <Select<number>
                                value={priority}
                                onChange={(val) => setPriority(val)}
                                options={[0, 1, 2, 3].map((p) => ({
                                  value: p,
                                  label: (
                                    <span className={`${PRIORITY_META[p].pill} font-mono`}>
                                      P{p}
                                    </span>
                                  ),
                                }))}
                              />
                            </Form.Item>
                          </Col>
                          <Col xs={24} sm={12}>
                            <Form.Item label="标签 (tags)" style={{ marginBottom: 12 }}>
                              <Select<string[]>
                                mode="tags"
                                value={tags}
                                placeholder="回车新增标签"
                                onChange={(vals) => setTags(vals)}
                              />
                            </Form.Item>
                          </Col>
                          <Col xs={24} sm={12}>
                            <Form.Item label="修改备注 (note)" style={{ marginBottom: 12 }}>
                              <Input
                                value={note}
                                placeholder="说明本次修订原因，将写入版本历史"
                                onChange={(e) => setNote(e.target.value)}
                              />
                            </Form.Item>
                          </Col>
                        </Row>
                      </Form>

                      <StepsEditor
                        caseType={detail.case_type}
                        value={steps}
                        onChange={setSteps}
                        onModeErrorChange={setStepsError}
                      />
                    </Col>

                    <Col xs={24} lg={8}>
                      <div className="aitp-step-card-box" style={{ height: '100%' }}>
                        <Space
                          style={{
                            width: '100%',
                            justifyContent: 'space-between',
                            marginBottom: 12,
                          }}
                        >
                          <Typography.Text strong style={{ color: 'var(--text-primary)' }}>
                            RAG 引用依据
                          </Typography.Text>
                          <span className="pill-indigo font-mono tabular-nums">
                            {detail.citations.length}
                          </span>
                        </Space>

                        {detail.citations.length === 0 ? (
                          <Empty
                            image={Empty.PRESENTED_IMAGE_SIMPLE}
                            description="当前用例暂无 RAG 知识库引用依据"
                          />
                        ) : (
                          <div>
                            {detail.citations.map((cite) => {
                              const docMeta = DOC_TYPE_META[cite.doc_type] ?? {
                                label: cite.doc_type,
                                pill: 'pill-info',
                              };
                              const bugId = extractBugId(`${cite.title} ${cite.snippet}`);
                              return (
                                <div key={`${cite.chunk_id}-${cite.title}`} className="aitp-citation-card">
                                  <Space size={6} wrap style={{ marginBottom: 6 }}>
                                    <span className={docMeta.pill}>{docMeta.label}</span>
                                    {bugId ? (
                                      <span className="pill-fail font-mono">依据 {bugId}</span>
                                    ) : null}
                                    <span
                                      className="font-mono tabular-nums"
                                      style={{ fontSize: 11, color: 'var(--text-muted)' }}
                                    >
                                      #{cite.chunk_id}
                                    </span>
                                  </Space>
                                  <div
                                    style={{
                                      fontSize: 13,
                                      fontWeight: 600,
                                      color: 'var(--text-primary)',
                                      marginBottom: 4,
                                    }}
                                  >
                                    {cite.title}
                                  </div>
                                  <div
                                    style={{
                                      fontSize: 12,
                                      lineHeight: 1.55,
                                      color: 'var(--text-secondary)',
                                      wordBreak: 'break-word',
                                    }}
                                  >
                                    {cite.snippet}
                                  </div>
                                </div>
                              );
                            })}
                          </div>
                        )}
                      </div>
                    </Col>
                  </Row>
                </Space>
              ),
            },
            {
              key: 'revisions',
              label: `版本历史 (v${detail.version})`,
              children: (
                <CaseRevisionsTab caseId={detail.id} caseVersion={detail.version} />
              ),
            },
            {
              key: 'datasets',
              label: '测试数据',
              children: (
                <CaseDatasetsTab caseId={detail.id} caseType={detail.case_type} />
              ),
            },
          ]}
        />
      )}
    </Drawer>
  );
}
