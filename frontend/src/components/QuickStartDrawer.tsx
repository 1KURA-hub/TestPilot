import {
  ArrowRightOutlined,
  CheckCircleOutlined,
  CompassOutlined,
  FileDoneOutlined,
  ShareAltOutlined,
} from '@ant-design/icons';
import { Button, Drawer, Space, Steps, Tooltip } from 'antd';
import { useNavigate } from 'react-router-dom';
import type { ApiSchemas } from '../api/client';

type Run = ApiSchemas['Run'];

export interface QuickStartDrawerProps {
  open: boolean;
  onClose: () => void;
  hasSession: boolean;
  creatingSession: boolean;
  runs: Run[];
  preferredReportRun: Run | null;
  onCreateSession: () => Promise<unknown>;
}

interface QuickStartStep {
  num: number;
  title: string;
  module: string;
  modulePill: string;
  desc: string;
  actionLabel: string;
  targetPath?: string;
}

const QUICKSTART_STEPS: QuickStartStep[] = [
  {
    num: 1,
    title: '进入示例项目',
    module: '示例数据',
    modulePill: 'pill-indigo',
    desc: '打开即预置业务文档、测试用例、变更记录与历史测试报告。',
    actionLabel: '重置数据',
  },
  {
    num: 2,
    title: 'RAG 知识库搜「订单数量上限」',
    module: '① RAG',
    modulePill: 'pill-cyan',
    desc: '命中业务规则与 BUG-0312 历史缺陷，直观展示相似度分数。',
    actionLabel: '一键检索',
    targetPath: '/knowledge?q=' + encodeURIComponent('订单数量上限'),
  },
  {
    num: 3,
    title: '为 POST /api/orders 生成用例',
    module: '② 用例',
    modulePill: 'pill-indigo',
    desc: 'AI 生成四类草稿且每条带 RAG 知识库引用，支持编辑后确认入库。',
    actionLabel: '打开生成台',
    targetPath: '/cases?action=generate&endpoint=' + encodeURIComponent('POST /api/orders'),
  },
  {
    num: 4,
    title: '生成边界测试数据',
    module: '③ 数据',
    modulePill: 'pill-cyan',
    desc: '自动生成 qty = 0/1/98/99/100/-1/"abc"/null 等边界值与期望码。',
    actionLabel: '前往造数',
    targetPath: '/cases?action=datasets',
  },
  {
    num: 5,
    title: '运行全量基准测试',
    module: '④ 执行',
    modulePill: 'pill-pass',
    desc: '实时查看 SSE 日志流与每步耗时，确认无故障环境下用例全部通过。',
    actionLabel: '运行测试',
    targetPath: '/runs?mode=baseline',
  },
  {
    num: 6,
    title: '模拟 4 项典型故障',
    module: '故障模拟',
    modulePill: 'pill-heal',
    desc: '开启 500、边界 Bug、接口 v2 变更与 UI 改版，右侧被测页面 DOM 实时变化。',
    actionLabel: '开启模拟',
    targetPath: '/target?preset=demo4',
  },
  {
    num: 7,
    title: '精准回归选集',
    module: '⑥ 选集',
    modulePill: 'pill-indigo',
    desc: '接口变更对比自动识别字段改名与必填新增，高压缩比筛出风险用例。',
    actionLabel: '计算选集',
    targetPath: '/regression',
  },
  {
    num: 8,
    title: '运行选集（开启自愈）',
    module: '④⑤ 自愈',
    modulePill: 'pill-heal',
    desc: 'UI 定位器与 API 字段漂移自动自愈，真实 500 与边界缺陷继续失败。',
    actionLabel: '执行选集',
    targetPath: '/runs?mode=regression',
  },
  {
    num: 9,
    title: '查看测试报告并导出 / 分享',
    module: '⑦ 报告',
    modulePill: 'pill-pass',
    desc: '一页汇总指标、压缩率、根因簇与自愈 Diff，一键导出 MD 或复制只读链接。',
    actionLabel: '打开报告',
  },
];

export function QuickStartDrawer({
  open,
  onClose,
  hasSession,
  creatingSession,
  runs,
  preferredReportRun,
  onCreateSession,
}: QuickStartDrawerProps) {
  const navigate = useNavigate();

  const currentStageIndex = !hasSession
    ? 0
    : runs.some((r) => r.trigger === 'regression')
      ? 3
      : runs.length > 0
        ? 1
        : 0;

  const handleStepClick = (step: QuickStartStep) => {
    if (step.num === 1) {
      if (!hasSession) {
        void onCreateSession();
      } else {
        onClose();
        navigate('/runs');
      }
      return;
    }
    if (step.num === 9) {
      onClose();
      if (preferredReportRun) {
        navigate(`/runs/${preferredReportRun.id}/report`);
      } else {
        navigate('/runs/latest/report');
      }
      return;
    }
    if (step.targetPath) {
      onClose();
      navigate(step.targetPath);
    }
  };

  return (
    <Drawer
      placement="right"
      width={540}
      open={open}
      onClose={onClose}
      title={
        <Space size={8} align="center">
          <CompassOutlined style={{ color: 'var(--accent-indigo)' }} />
          <span>快速上手指南</span>
          <span className="pill-indigo">9 步闭环</span>
        </Space>
      }
      extra={
        preferredReportRun ? (
          <Space size={6}>
            <Button
              size="small"
              icon={<FileDoneOutlined />}
              onClick={() => {
                onClose();
                navigate(`/runs/${preferredReportRun.id}/report`);
              }}
            >
              直达报告 #{preferredReportRun.id}
            </Button>
            <Tooltip title="在新窗口打开只读分享页">
              <Button
                size="small"
                icon={<ShareAltOutlined />}
                aria-label="只读分享"
                onClick={() =>
                  window.open(
                    `/r/${preferredReportRun.report_token}`,
                    '_blank',
                    'noopener,noreferrer',
                  )
                }
              />
            </Tooltip>
          </Space>
        ) : null
      }
    >
      <div className="aitp-playbook-stages">
        <Steps
          size="small"
          current={currentStageIndex}
          items={[
            { title: '准备与知识', description: '步骤 1–2' },
            { title: '生成与造数', description: '步骤 3–5' },
            { title: '故障与选集', description: '步骤 6–8' },
            { title: '报告与分享', description: '步骤 9' },
          ]}
        />
      </div>

      <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
        {QUICKSTART_STEPS.map((step) => {
          const isStep1Done = step.num === 1 && hasSession;
          const actionText =
            step.num === 1 && hasSession
              ? '已就绪 · 去执行'
              : step.num === 9 && preferredReportRun
                ? `打开报告 #${preferredReportRun.id}`
                : step.actionLabel;
          const disabledForGuest = !hasSession && step.num > 1;

          return (
            <button
              key={step.num}
              type="button"
              className={`aitp-playbook-card${
                isStep1Done ? ' aitp-playbook-card--done' : ''
              }${disabledForGuest ? ' aitp-playbook-card--locked' : ''}`}
              onClick={() => handleStepClick(step)}
            >
              <div className="aitp-playbook-head">
                <Space size={8} align="center" style={{ minWidth: 0 }}>
                  <span
                    className={`aitp-playbook-index${
                      isStep1Done ? ' aitp-playbook-index--done' : ''
                    }`}
                  >
                    {isStep1Done ? <CheckCircleOutlined /> : step.num}
                  </span>
                  <span className="aitp-playbook-title">{step.title}</span>
                </Space>
                <span className={step.modulePill}>{step.module}</span>
              </div>
              <div className="aitp-playbook-desc">{step.desc}</div>
              <div className="aitp-playbook-foot">
                <span className="aitp-step-card-link">
                  {step.num === 1 && creatingSession ? '正在创建沙箱...' : actionText}{' '}
                  <ArrowRightOutlined style={{ fontSize: 11 }} />
                </span>
              </div>
            </button>
          );
        })}
      </div>
    </Drawer>
  );
}
