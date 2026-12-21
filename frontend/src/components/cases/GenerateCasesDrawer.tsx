import { ImportOutlined, ThunderboltOutlined } from '@ant-design/icons';
import {
  Alert,
  App as AntdApp,
  AutoComplete,
  Button,
  Checkbox,
  Drawer,
  Empty,
  Form,
  Input,
  InputNumber,
  Select,
  Space,
  Typography,
} from 'antd';
import { useEffect, useMemo, useState } from 'react';
import { apiClient, type ApiSchemas } from '../../api/client';
import { useSession } from '../../contexts/SessionContext';
import { AiMetaBadges } from '../AiMetaBadges';
import { CASE_CATEGORY_META, PRIORITY_META, TARGET_ENDPOINTS } from './caseConstants';

type Spec = ApiSchemas['Spec'];
type Case = ApiSchemas['Case'];
type Category = Case['category'];
type GeneratedCases = ApiSchemas['GeneratedCases'];

export interface GenerateCasesDrawerProps {
  open: boolean;
  projectId: number;
  specs: Spec[];
  existingEndpoints: string[];
  initialEndpoint?: string;
  onClose: () => void;
  onImportLiveSpec: () => Promise<number | null>;
  onGenerated: (payload: GeneratedCases) => void;
}

const ALL_CATEGORIES: Category[] = ['positive', 'boundary', 'negative', 'auth'];

export function GenerateCasesDrawer({
  open,
  projectId,
  specs,
  existingEndpoints,
  initialEndpoint,
  onClose,
  onImportLiveSpec,
  onGenerated,
}: GenerateCasesDrawerProps) {
  const { message } = AntdApp.useApp();
  const { refreshSession } = useSession();

  const [specId, setSpecId] = useState<number | undefined>(undefined);
  const [endpoint, setEndpoint] = useState<string>('POST /api/orders');
  const [categories, setCategories] = useState<Category[]>(ALL_CATEGORIES);
  const [countPerCategory, setCountPerCategory] = useState<number>(1);
  const [extraRequirement, setExtraRequirement] = useState<string>('');
  const [generating, setGenerating] = useState(false);
  const [importing, setImporting] = useState(false);
  const [result, setResult] = useState<GeneratedCases | null>(null);

  useEffect(() => {
    if (open && specs.length > 0 && (specId === undefined || !specs.some((s) => s.id === specId))) {
      setSpecId(specs[specs.length - 1].id);
    }
  }, [open, specs, specId]);

  useEffect(() => {
    if (open && initialEndpoint) {
      setEndpoint(initialEndpoint);
    }
  }, [open, initialEndpoint]);

  const endpointOptions = useMemo(() => {
    const unique = Array.from(new Set([...TARGET_ENDPOINTS, ...existingEndpoints]));
    return unique.map((value) => ({ value, label: value }));
  }, [existingEndpoints]);

  const handleImport = async () => {
    setImporting(true);
    try {
      const id = await onImportLiveSpec();
      if (id !== null) {
        setSpecId(id);
      }
    } finally {
      setImporting(false);
    }
  };

  const handleGenerate = async () => {
    if (!specId) {
      void message.warning('请先选择或同步一个接口文档版本');
      return;
    }
    if (!endpoint.trim()) {
      void message.warning('请选择或输入目标接口 endpoint');
      return;
    }
    if (categories.length === 0) {
      void message.warning('请至少选择一种覆盖类别');
      return;
    }

    setGenerating(true);
    setResult(null);
    try {
      const { data, response } = await apiClient.POST(
        '/api/v1/projects/{pid}/cases/generate',
        {
          params: { path: { pid: projectId } },
          body: {
            spec_id: specId,
            endpoint: endpoint.trim(),
            categories,
            count_per_category: countPerCategory,
            extra_requirement: extraRequirement.trim(),
          },
        },
      );
      if (response.ok && data) {
        setResult(data);
        onGenerated(data);
        void refreshSession();
        void message.success(`已生成 ${data.cases.length} 条草稿用例`);
      }
    } finally {
      setGenerating(false);
    }
  };

  return (
    <Drawer
      title="AI 生成用例工作台"
      width={600}
      open={open}
      onClose={onClose}
      extra={
        <Button
          type="primary"
          icon={<ThunderboltOutlined />}
          loading={generating}
          disabled={!specId || categories.length === 0}
          onClick={() => void handleGenerate()}
        >
          开始生成
        </Button>
      }
    >
      <Space direction="vertical" size={16} style={{ width: '100%' }}>
        <Form layout="vertical">
          <Form.Item
            label="接口文档版本 (spec_id)"
            required
            extra={
              specs.length === 0
                ? '当前项目暂无已同步接口文档，请先点击下方按钮同步线上接口'
                : undefined
            }
          >
            <Space.Compact style={{ width: '100%' }}>
              <Select<number>
                placeholder="选择接口文档快照"
                value={specId}
                style={{ width: '100%' }}
                onChange={(val) => setSpecId(val)}
                options={specs.map((spec) => ({
                  value: spec.id,
                  label: `#${spec.id} · v${spec.version}（${spec.source}）`,
                }))}
              />
              <Button
                icon={<ImportOutlined />}
                loading={importing}
                onClick={() => void handleImport()}
              >
                同步线上接口
              </Button>
            </Space.Compact>
          </Form.Item>

          <Form.Item label="目标接口 (endpoint)" required extra="示例：POST /api/orders">
            <AutoComplete
              className="font-mono"
              value={endpoint}
              options={endpointOptions}
              onChange={(val) => setEndpoint(val)}
              placeholder="POST /api/orders"
            />
          </Form.Item>

          <Form.Item label="覆盖类别" required>
            <Checkbox.Group<Category>
              value={categories}
              onChange={(vals) => setCategories(vals)}
              options={ALL_CATEGORIES.map((cat) => ({
                value: cat,
                label: `${CASE_CATEGORY_META[cat].label} (${cat})`,
              }))}
            />
          </Form.Item>

          <Form.Item label="每类生成数量">
            <InputNumber
              min={1}
              max={5}
              value={countPerCategory}
              onChange={(val) => setCountPerCategory(typeof val === 'number' ? val : 1)}
            />
          </Form.Item>

          <Form.Item label="补充需求 (extra_requirement)">
            <Input.TextArea
              rows={3}
              value={extraRequirement}
              placeholder="例如：重点覆盖 quantity=99 边界值及优惠券 SAVE10 不可叠加规则"
              onChange={(e) => setExtraRequirement(e.target.value)}
            />
          </Form.Item>
        </Form>

        {generating ? (
          <Alert
            type="info"
            showIcon
            message="正在检索 RAG 知识库并调用 AI 生成草稿用例..."
            description="服务端同步执行 strict Tool Calling 结构化输出与 DSL 校验，通常耗时 5–25 秒；命中演示缓存时将秒级返回。"
          />
        ) : null}

        {result ? (
          <div className="aitp-step-card-box">
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: 8,
                flexWrap: 'wrap',
                marginBottom: 10,
              }}
            >
              <Typography.Text strong style={{ color: 'var(--text-primary)' }}>
                本次生成草稿（{result.cases.length} 条）
              </Typography.Text>
              <AiMetaBadges meta={result.meta} />
            </div>

            {result.cases.length === 0 ? (
              <Empty description="未生成用例" image={Empty.PRESENTED_IMAGE_SIMPLE} />
            ) : (
              <Space direction="vertical" size={8} style={{ width: '100%' }}>
                {result.cases.map((item) => (
                  <div key={item.id} className="aitp-citation-card">
                    <Space size={6} wrap>
                      <span className="font-mono tabular-nums" style={{ color: 'var(--text-muted)', fontSize: 12 }}>
                        #{item.id}
                      </span>
                      <Typography.Text strong style={{ color: 'var(--text-primary)' }}>
                        {item.title}
                      </Typography.Text>
                      <span className={CASE_CATEGORY_META[item.category].pill}>
                        {CASE_CATEGORY_META[item.category].label}
                      </span>
                      <span className={`${PRIORITY_META[item.priority]?.pill ?? 'pill-info'} font-mono`}>
                        P{item.priority}
                      </span>
                      <span className="pill-info font-mono tabular-nums">
                        引用 {item.citations.length}
                      </span>
                    </Space>
                  </div>
                ))}
              </Space>
            )}
          </div>
        ) : null}
      </Space>
    </Drawer>
  );
}
