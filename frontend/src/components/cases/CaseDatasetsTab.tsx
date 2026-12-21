import { DeleteOutlined, PlusOutlined, SaveOutlined, ThunderboltOutlined } from '@ant-design/icons';
import {
  App as AntdApp,
  Button,
  Checkbox,
  Empty,
  Input,
  InputNumber,
  Select,
  Skeleton,
  Space,
  Switch,
  Table,
  Tooltip,
  Typography,
} from 'antd';
import type { ColumnsType } from 'antd/es/table';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { apiClient, type ApiSchemas } from '../../api/client';
import { useSession } from '../../contexts/SessionContext';
import { AiMetaBadges } from '../AiMetaBadges';
import { DATASET_CATEGORY_META } from './caseConstants';

type CaseType = ApiSchemas['Case']['case_type'];
type Dataset = ApiSchemas['Dataset'];
type DataRow = ApiSchemas['DataRow'];
type Strategy = DataRow['category'];
type AiMeta = ApiSchemas['AiMeta'];

export interface CaseDatasetsTabProps {
  caseId: number;
  caseType: CaseType;
}

interface EditableRow {
  rowKey: string;
  name: string;
  category: Strategy;
  valuesText: string;
  status: number;
}

const ALL_STRATEGIES: Strategy[] = ['boundary', 'equivalence', 'invalid', 'linked'];

const STRATEGY_OPTIONS: Array<{ value: Strategy; label: string }> = [
  { value: 'boundary', label: '边界值 (boundary)' },
  { value: 'equivalence', label: '等价类 (equivalence)' },
  { value: 'invalid', label: '非法值 (invalid)' },
  { value: 'linked', label: '上下游关联 (linked)' },
];

let rowCounter = 1;
function nextRowKey(): string {
  rowCounter += 1;
  return `row-${rowCounter}`;
}

function toEditableRows(rows: DataRow[]): EditableRow[] {
  return rows.map((row) => ({
    rowKey: nextRowKey(),
    name: row.name,
    category: row.category,
    valuesText: JSON.stringify(row.values),
    status: row.expect.status,
  }));
}

function validateJsonObject(text: string): { ok: true; value: Record<string, unknown> } | { ok: false; error: string } {
  try {
    const parsed: unknown = JSON.parse(text);
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
      return { ok: false, error: '需为 JSON 对象' };
    }
    return { ok: true, value: parsed as Record<string, unknown> };
  } catch {
    return { ok: false, error: 'JSON 格式错误' };
  }
}

export function CaseDatasetsTab({ caseId, caseType }: CaseDatasetsTabProps) {
  const { message } = AntdApp.useApp();
  const { refreshSession } = useSession();

  const [datasets, setDatasets] = useState<Dataset[]>([]);
  const [selectedDatasetId, setSelectedDatasetId] = useState<number | null>(null);
  const [editableRows, setEditableRows] = useState<EditableRow[]>([]);
  const [dirty, setDirty] = useState(false);

  const [strategies, setStrategies] = useState<Strategy[]>(ALL_STRATEGIES);
  const [useLlm, setUseLlm] = useState(true);
  const [lastMeta, setLastMeta] = useState<AiMeta | null>(null);

  const [loading, setLoading] = useState(false);
  const [generating, setGenerating] = useState(false);
  const [saving, setSaving] = useState(false);

  const loadDatasets = useCallback(async () => {
    setLoading(true);
    try {
      const { data, response } = await apiClient.GET(
        '/api/v1/cases/{id}/datasets',
        { params: { path: { id: caseId } } },
      );
      if (response.ok && data) {
        setDatasets(data);
        if (data.length > 0) {
          const target = data[data.length - 1];
          setSelectedDatasetId(target.id);
          setEditableRows(toEditableRows(target.rows));
          setDirty(false);
        } else {
          setSelectedDatasetId(null);
          setEditableRows([]);
          setDirty(false);
        }
      }
    } finally {
      setLoading(false);
    }
  }, [caseId]);

  useEffect(() => {
    setLastMeta(null);
    void loadDatasets();
  }, [loadDatasets]);

  const activeDataset = useMemo(
    () => datasets.find((ds) => ds.id === selectedDatasetId) ?? null,
    [datasets, selectedDatasetId],
  );

  const handleSelectDataset = (id: number) => {
    const target = datasets.find((ds) => ds.id === id);
    if (!target) return;
    setSelectedDatasetId(id);
    setEditableRows(toEditableRows(target.rows));
    setDirty(false);
  };

  const handleGenerate = async () => {
    if (strategies.length === 0) {
      void message.warning('请至少选择一种数据生成策略');
      return;
    }
    setGenerating(true);
    try {
      const { data, response } = await apiClient.POST(
        '/api/v1/cases/{id}/datasets/generate',
        {
          params: { path: { id: caseId } },
          body: {
            strategies,
            use_llm: useLlm,
          },
        },
      );
      if (response.ok && data) {
        setDatasets((prev) => [...prev, data.dataset]);
        setSelectedDatasetId(data.dataset.id);
        setEditableRows(toEditableRows(data.dataset.rows));
        setLastMeta(data.meta);
        setDirty(false);
        void refreshSession();
        void message.success(`已生成 ${data.dataset.rows.length} 行测试数据`);
      }
    } finally {
      setGenerating(false);
    }
  };

  const updateRow = (rowKey: string, patch: Partial<EditableRow>) => {
    setEditableRows((prev) =>
      prev.map((row) => (row.rowKey === rowKey ? { ...row, ...patch } : row)),
    );
    setDirty(true);
  };

  const handleAddRow = () => {
    setEditableRows((prev) => [
      ...prev,
      {
        rowKey: nextRowKey(),
        name: `自定义行_${prev.length + 1}`,
        category: 'boundary',
        valuesText: '{"sku_id": 1, "quantity": 1}',
        status: 201,
      },
    ]);
    setDirty(true);
  };

  const handleRemoveRow = (rowKey: string) => {
    setEditableRows((prev) => prev.filter((row) => row.rowKey !== rowKey));
    setDirty(true);
  };

  const hasInvalidRow = useMemo(
    () =>
      editableRows.some(
        (row) => !row.name.trim() || !validateJsonObject(row.valuesText).ok,
      ),
    [editableRows],
  );

  const handleSave = async () => {
    if (!activeDataset) return;
    const rows: DataRow[] = [];
    for (let i = 0; i < editableRows.length; i += 1) {
      const r = editableRows[i];
      if (!r.name.trim()) {
        void message.error(`第 ${i + 1} 行名称不能为空`);
        return;
      }
      const parsed = validateJsonObject(r.valuesText);
      if (!parsed.ok) {
        void message.error(`第 ${i + 1} 行输入值 JSON 不合法：${parsed.error}`);
        return;
      }
      rows.push({
        name: r.name.trim(),
        category: r.category,
        values: parsed.value,
        expect: { status: r.status },
      });
    }

    setSaving(true);
    try {
      const { data, response } = await apiClient.PUT('/api/v1/datasets/{id}', {
        params: { path: { id: activeDataset.id } },
        body: { rows },
      });
      if (response.ok && data) {
        setDatasets((prev) => prev.map((ds) => (ds.id === data.id ? data : ds)));
        setEditableRows(toEditableRows(data.rows));
        setDirty(false);
        void message.success('测试数据集已保存');
      }
    } finally {
      setSaving(false);
    }
  };

  const columns: ColumnsType<EditableRow> = [
    {
      title: '行名 (name)',
      dataIndex: 'name',
      key: 'name',
      width: 170,
      render: (val: string, record) => (
        <Input
          size="small"
          value={val}
          status={!val.trim() ? 'error' : undefined}
          onChange={(e) => updateRow(record.rowKey, { name: e.target.value })}
        />
      ),
    },
    {
      title: '类别 (category)',
      dataIndex: 'category',
      key: 'category',
      width: 145,
      render: (val: Strategy, record) => {
        const meta = DATASET_CATEGORY_META[val];
        return (
          <Select<Strategy>
            size="small"
            style={{ width: '100%' }}
            value={val}
            onChange={(category) => updateRow(record.rowKey, { category })}
            options={ALL_STRATEGIES.map((st) => ({
              value: st,
              label: (
                <span className={`${DATASET_CATEGORY_META[st].pill} font-mono`}>
                  {DATASET_CATEGORY_META[st].label}
                </span>
              ),
            }))}
            labelRender={() => (
              <span className={`${meta.pill} font-mono`}>{meta.label}</span>
            )}
          />
        );
      },
    },
    {
      title: '输入值 JSON (values)',
      dataIndex: 'valuesText',
      key: 'valuesText',
      render: (val: string, record) => {
        const check = validateJsonObject(val);
        return (
          <div>
            <Input.TextArea
              size="small"
              className="aitp-inline-json"
              autoSize={{ minRows: 1, maxRows: 4 }}
              value={val}
              status={!check.ok ? 'error' : undefined}
              onChange={(e) => updateRow(record.rowKey, { valuesText: e.target.value })}
            />
            {!check.ok ? (
              <div style={{ fontSize: 11, color: 'var(--fail-fg)', marginTop: 2 }}>
                {check.error}
              </div>
            ) : null}
          </div>
        );
      },
    },
    {
      title: '期望状态码',
      dataIndex: 'status',
      key: 'status',
      width: 105,
      render: (val: number, record) => (
        <InputNumber
          size="small"
          className="font-mono tabular-nums"
          min={100}
          max={599}
          style={{ width: '100%' }}
          value={val}
          onChange={(next) =>
            updateRow(record.rowKey, {
              status: typeof next === 'number' ? next : 200,
            })
          }
        />
      ),
    },
    {
      title: '操作',
      key: 'actions',
      width: 60,
      align: 'center',
      render: (_, record) => (
        <Button
          size="small"
          type="text"
          danger
          icon={<DeleteOutlined />}
          aria-label="删除数据行"
          onClick={() => handleRemoveRow(record.rowKey)}
        />
      ),
    },
  ];

  const isUiCase = caseType === 'ui';
  const modeLabel =
    activeDataset && typeof activeDataset.strategy?.mode === 'string'
      ? activeDataset.strategy.mode
      : null;

  return (
    <Space direction="vertical" size={14} style={{ width: '100%' }}>
      <div className="aitp-step-card-box">
        <Space direction="vertical" size={10} style={{ width: '100%' }}>
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 12,
              flexWrap: 'wrap',
            }}
          >
            <Checkbox.Group<Strategy>
              value={strategies}
              options={STRATEGY_OPTIONS}
              onChange={(vals) => setStrategies(vals)}
              disabled={isUiCase}
            />
            <Tooltip title={isUiCase ? '当前仅支持为 API 用例生成测试数据集' : undefined}>
              <Button
                type="primary"
                icon={<ThunderboltOutlined />}
                loading={generating}
                disabled={isUiCase || strategies.length === 0}
                onClick={() => void handleGenerate()}
              >
                生成测试数据
              </Button>
            </Tooltip>
          </div>

          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 12,
              flexWrap: 'wrap',
            }}
          >
            <Space size={8}>
              <Switch
                size="small"
                checked={useLlm}
                disabled={isUiCase}
                onChange={(checked) => setUseLlm(checked)}
              />
              <Typography.Text style={{ fontSize: 12.5, color: 'var(--text-secondary)' }}>
                结合业务规则 AI 抽取约束
              </Typography.Text>
            </Space>

            {lastMeta ? (
              <AiMetaBadges meta={lastMeta} />
            ) : modeLabel ? (
              <span className="pill-info font-mono">mode: {modeLabel}</span>
            ) : null}
          </div>
        </Space>
      </div>

      {loading ? (
        <Skeleton active paragraph={{ rows: 6 }} />
      ) : datasets.length === 0 ? (
        <Empty
          description={
            isUiCase
              ? 'UI 用例暂不支持自动生成数据集'
              : '暂无测试数据集，点击上方「生成测试数据」按边界值/等价类/异常值自动造数'
          }
          style={{ padding: '28px 0' }}
        />
      ) : (
        <Space direction="vertical" size={10} style={{ width: '100%' }}>
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 10,
              flexWrap: 'wrap',
            }}
          >
            <Space size={8} wrap>
              <Select<number>
                size="small"
                style={{ minWidth: 220 }}
                value={selectedDatasetId ?? undefined}
                onChange={handleSelectDataset}
                options={datasets.map((ds) => ({
                  value: ds.id,
                  label: `#${ds.id} ${ds.name}（${ds.rows.length} 行）`,
                }))}
              />
              {dirty ? <span className="pill-heal">有未保存修改</span> : null}
            </Space>

            <Space size={8} wrap>
              <Button size="small" icon={<PlusOutlined />} onClick={handleAddRow}>
                新增行
              </Button>
              <Button
                size="small"
                type="primary"
                icon={<SaveOutlined />}
                loading={saving}
                disabled={!activeDataset || hasInvalidRow}
                onClick={() => void handleSave()}
              >
                保存数据集
              </Button>
            </Space>
          </div>

          <Table<EditableRow>
            rowKey="rowKey"
            size="small"
            columns={columns}
            dataSource={editableRows}
            pagination={false}
            scroll={{ x: 760 }}
            locale={{ emptyText: '数据集为空，点击「新增行」添加数据' }}
          />
        </Space>
      )}
    </Space>
  );
}
