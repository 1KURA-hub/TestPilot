import { App as AntdApp, Button, Drawer, Popconfirm, Select, Space, Typography, Upload } from 'antd';
import type { UploadFile } from 'antd/es/upload/interface';
import { InboxOutlined, UploadOutlined } from '@ant-design/icons';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { apiClient, type ApiSchemas } from '../api/client';
import { DOC_TYPE_META, extractBugId } from '../components/cases/caseConstants';
import { EngineeringKnowledgePanel } from '../components/EngineeringKnowledgePanel';
import { StudioIcon, type StudioIconName } from '../components/StudioIcon';
import { useSession } from '../contexts/SessionContext';

type Document = ApiSchemas['Document'];
type DocType = Document['doc_type'];
type SearchHit = ApiSchemas['SearchHit'];

const MAX_BYTES = 1024 * 1024;
const MAX_DOCS = 10;
const ALLOWED_EXTS = ['.md', '.txt', '.json', '.yaml', '.yml'];

const DOC_TYPE_OPTIONS: Array<{ value: DocType; label: string }> = [
  { value: 'requirement', label: '需求文档' },
  { value: 'openapi', label: '接口文档' },
  { value: 'rule', label: '业务规则' },
  { value: 'defect', label: '历史缺陷' },
  { value: 'insight', label: '运行洞察' },
];

const DOC_ICON: Record<DocType, StudioIconName> = {
  requirement: 'doc',
  openapi: 'code',
  rule: 'book',
  defect: 'bug',
  insight: 'pulse',
};

const QUICK_QUERIES = ['订单数量上限', '优惠券 SAVE10', '重复支付', 'BUG-0312'];

function Highlighted({ text, query }: { text: string; query: string }) {
  const q = query.trim();
  if (!q) return <>{text}</>;
  const parts = text.split(q);
  if (parts.length === 1) return <>{text}</>;
  return (
    <>
      {parts.map((part, i) => (
        <span key={i}>
          {part}
          {i < parts.length - 1 ? <mark>{q}</mark> : null}
        </span>
      ))}
    </>
  );
}

export function KnowledgePage() {
  const navigate = useNavigate();
  const { message } = AntdApp.useApp();
  const [searchParams] = useSearchParams();
  const { session, isReadOnly, projectEpoch, loading: sessionLoading, refreshSession } =
    useSession();

  const [docs, setDocs] = useState<Document[]>([]);
  const [loadingDocs, setLoadingDocs] = useState(false);

  const [uploadOpen, setUploadOpen] = useState(false);
  const [uploadDocType, setUploadDocType] = useState<DocType>('rule');
  const [fileList, setFileList] = useState<UploadFile[]>([]);
  const [uploading, setUploading] = useState(false);
  const [deletingId, setDeletingId] = useState<number | null>(null);

  const [kbTab, setKbTab] = useState<'rag' | 'symbols' | 'syncs'>('symbols');
  const [query, setQuery] = useState('');
  const [searching, setSearching] = useState(false);
  const [hits, setHits] = useState<SearchHit[]>([]);
  const [hasSearched, setHasSearched] = useState(false);
  const autoSearchDoneRef = useRef<string | null>(null);
  const docsSeqRef = useRef(0);

  const pid = session?.project_id ?? null;

  const loadDocs = useCallback(async (projectId: number) => {
    const seq = ++docsSeqRef.current;
    setLoadingDocs(true);
    try {
      const { data, response } = await apiClient.GET(
        '/api/v1/projects/{pid}/kb/documents',
        { params: { path: { pid: projectId } } },
      );
      if (seq === docsSeqRef.current && response.ok && data) setDocs(data);
    } finally {
      if (seq === docsSeqRef.current) setLoadingDocs(false);
    }
  }, []);

  useEffect(() => {
    docsSeqRef.current += 1;
    autoSearchDoneRef.current = null;
    setDocs([]);
    setHits([]);
    setHasSearched(false);
    setUploadOpen(false);
    setFileList([]);
    if (pid === null) return;
    void loadDocs(pid);
  }, [pid, projectEpoch, loadDocs]);

  const handleBeforeUpload = (file: File) => {
    const dotIndex = file.name.lastIndexOf('.');
    const ext = dotIndex >= 0 ? file.name.slice(dotIndex).toLowerCase() : '';
    if (!ALLOWED_EXTS.includes(ext)) {
      void message.error(`不支持的文件格式，请上传 ${ALLOWED_EXTS.join(' / ')}`);
      return Upload.LIST_IGNORE;
    }
    if (file.size > MAX_BYTES) {
      void message.error('文件大小超出限制（单个文档需 ≤ 1MB）');
      return Upload.LIST_IGNORE;
    }
    if (docs.length >= MAX_DOCS) {
      void message.warning(`当前项目文档已达上限（最多 ${MAX_DOCS} 份）`);
      return Upload.LIST_IGNORE;
    }
    return false;
  };

  const handleUpload = async () => {
    if (pid === null) return;
    const targetFile = fileList[0]?.originFileObj;
    if (!targetFile) {
      void message.warning('请先选择文件');
      return;
    }
    const formData = new FormData();
    formData.append('doc_type', uploadDocType);
    formData.append('file', targetFile);
    setUploading(true);
    try {
      const { data, response } = await apiClient.POST(
        '/api/v1/projects/{pid}/kb/documents',
        {
          params: { path: { pid } },
          body: { doc_type: uploadDocType, file: targetFile.name },
          bodySerializer: () => formData,
        },
      );
      if (response.ok && data) {
        setFileList([]);
        setUploadOpen(false);
        void message.success(`上传成功（切分为 ${data.chunks} 个向量分块）`);
        void loadDocs(pid);
        void refreshSession();
      }
    } finally {
      setUploading(false);
    }
  };

  const handleDelete = async (docId: number) => {
    setDeletingId(docId);
    try {
      const { response } = await apiClient.DELETE('/api/v1/kb/documents/{id}', {
        params: { path: { id: docId } },
      });
      if (response.ok) {
        setDocs((prev) => prev.filter((item) => item.id !== docId));
        void message.success('文档已删除');
      }
    } finally {
      setDeletingId(null);
    }
  };

  const runSearch = useCallback(
    async (customQuery?: string) => {
      if (pid === null) return;
      const q = (customQuery ?? query).trim();
      if (!q) return;
      if (customQuery !== undefined) setQuery(customQuery);
      setSearching(true);
      setHasSearched(true);
      try {
        const { data, response } = await apiClient.POST(
          '/api/v1/projects/{pid}/kb/search',
          {
            params: { path: { pid } },
            body: { query: q, doc_types: null, top_k: 5 },
          },
        );
        if (response.ok && data) setHits(data);
      } finally {
        setSearching(false);
      }
    },
    [pid, query],
  );

  useEffect(() => {
    if (pid === null || isReadOnly) return;
    const presetQuery = searchParams.get('q')?.trim();
    if (!presetQuery || autoSearchDoneRef.current === presetQuery) return;
    autoSearchDoneRef.current = presetQuery;
    void runSearch(presetQuery);
  }, [pid, searchParams, runSearch]);

  if (sessionLoading) {
    return (
      <>
        <div className="intro"><div><h1>RAG 知识库</h1></div></div>
        <div className="empty">正在加载 RAG 知识库...</div>
      </>
    );
  }

  if (!session) {
    return (
      <>
        <div className="intro">
          <div>
            <h1>RAG 知识库</h1>
            <div className="lead">业务规则、历史缺陷与接口文档</div>
          </div>
        </div>
        <div className="empty">
          <div className="mb">请先登录正式账号以管理项目 RAG 知识库</div>
          <a className="btn primary" href="/aitp?view=demo">
            <StudioIcon name="report" size={15} />
            查看 DevFlow 只读报告
          </a>
        </div>
      </>
    );
  }

  return (
    <>
      <div className="intro">
        <div>
          <div className="row wrap">
            <h1>RAG 知识库</h1>
          </div>
          <div className="lead row wrap">业务规则、历史缺陷与接口文档</div>
        </div>
        <div className="group">
          {!isReadOnly ? (
            <button type="button" className="btn" onClick={() => setUploadOpen(true)}>
              <StudioIcon name="plus" size={15} />
              上传文档
            </button>
          ) : null}
          <button
            type="button"
            className="btn strong"
            onClick={() => navigate('/scenarios')}
          >
            <StudioIcon name="spark" size={16} />
            引用生成用例
          </button>
        </div>
      </div>

      <div className="tabs mb" role="tablist" aria-label="知识库视图">
        <button
          type="button"
          role="tab"
          aria-selected={kbTab === 'rag'}
          className={kbTab === 'rag' ? 'active' : ''}
          onClick={() => setKbTab('rag')}
        >
          业务资料 (RAG)
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={kbTab === 'symbols'}
          className={kbTab === 'symbols' ? 'active' : ''}
          onClick={() => setKbTab('symbols')}
        >
          工程符号与约定
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={kbTab === 'syncs'}
          className={kbTab === 'syncs' ? 'active' : ''}
          onClick={() => setKbTab('syncs')}
        >
          同步快照
        </button>
      </div>

      {kbTab !== 'rag' ? (
        <EngineeringKnowledgePanel mode={kbTab} />
      ) : (
        <>
      <div className="input kbsearch">
        <StudioIcon name="search" size={21} />
        <input
          placeholder="搜索规则、缺陷或接口"
          aria-label="检索 RAG 知识库"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') void runSearch();
          }}
        />
        {query ? (
          <button
            type="button"
            className="icon"
            aria-label="清空搜索"
            onClick={() => {
              setQuery('');
              setHits([]);
              setHasSearched(false);
            }}
          >
            <StudioIcon name="close" size={16} />
          </button>
        ) : null}
        <button
          type="button"
          className="btn primary"
          disabled={isReadOnly || searching || !query.trim()}
          onClick={() => void runSearch()}
        >
          检索
        </button>
      </div>

      {isReadOnly ? (
        <div className="sm muted" style={{ marginTop: 6, marginBottom: 12 }}>
          登录后可上传文档并执行 RAG 检索
        </div>
      ) : null}

      {docs.length > 0 && !isReadOnly ? (
        <div className="row hot wrap">
          <small>常用检索</small>
          {QUICK_QUERIES.map((example) => (
            <button
              key={example}
              type="button"
              className="link"
              onClick={() => void runSearch(example)}
            >
              {example}
            </button>
          ))}
        </div>
      ) : null}

      <div className="cols kb">
        <div>
          <div className="head">
            <h2>检索结果</h2>
            <div className="meta">{hasSearched ? `${hits.length} 条` : ''}</div>
          </div>
          {searching ? (
            <div className="empty">正在检索...</div>
          ) : !hasSearched ? (
            <div className="empty">
              {isReadOnly ? '当前为只读模式，登录后可上传文档并执行 RAG 检索' : '输入关键词检索项目 RAG 文档'}
            </div>
          ) : hits.length === 0 ? (
            <div className="empty">未找到相关内容</div>
          ) : (
            hits.map((hit) => {
              const docMeta = DOC_TYPE_META[hit.doc_type];
              const percent = Math.max(0, Math.min(100, hit.score * 100));
              const bugId = extractBugId(`${hit.title} ${hit.content}`);
              return (
                <div key={hit.chunk_id} className="listrow docrow">
                  <div className="grow">
                    <div className="row sm sub">
                      <StudioIcon name={DOC_ICON[hit.doc_type] ?? 'doc'} size={15} />
                      <span>{docMeta?.label ?? hit.doc_type}</span>
                      {bugId ? <span className="mono bad">{bugId}</span> : null}
                      <span className="mono ok">{percent.toFixed(1)}% 匹配</span>
                    </div>
                    <h3>
                      <Highlighted text={hit.title} query={query} />
                    </h3>
                    <p>
                      <Highlighted text={hit.content} query={query} />
                    </p>
                  </div>
                </div>
              );
            })
          )}
        </div>

        <div>
          <div className="head">
            <h2>
              <StudioIcon name="layers" size={18} />
              资料索引
            </h2>
            <div className="meta">
              <span>{docs.length} 条</span>
            </div>
          </div>
          {loadingDocs && docs.length === 0 ? (
            <div className="empty">加载中...</div>
          ) : docs.length === 0 ? (
            <div className="empty">暂无文档</div>
          ) : (
            docs.map((doc) => (
              <div key={doc.id} className="listrow">
                <StudioIcon name={DOC_ICON[doc.doc_type] ?? 'doc'} size={17} />
                <span className="grow truncate">{doc.title}</span>
                {!isReadOnly ? (
                  <Popconfirm
                    title="删除该 RAG 知识库文档？"
                    okText="删除"
                    cancelText="取消"
                    onConfirm={() => void handleDelete(doc.id)}
                  >
                    <button
                      type="button"
                      className="icon"
                      aria-label="删除文档"
                      disabled={deletingId === doc.id}
                    >
                      <StudioIcon name="close" size={14} />
                    </button>
                  </Popconfirm>
                ) : null}
              </div>
            ))
          )}
        </div>
      </div>
        </>
      )}

      <Drawer
        title={`上传文档（${docs.length} / ${MAX_DOCS}）`}
        open={uploadOpen}
        width={420}
        onClose={() => setUploadOpen(false)}
      >
        <Space direction="vertical" size={14} style={{ width: '100%' }}>
          <div>
            <Typography.Text style={{ fontSize: 12.5, color: 'var(--sub)' }}>
              文档类型
            </Typography.Text>
            <Select<DocType>
              style={{ width: '100%', marginTop: 6 }}
              value={uploadDocType}
              options={DOC_TYPE_OPTIONS}
              onChange={(val) => setUploadDocType(val)}
            />
          </div>

          <Upload.Dragger
            multiple={false}
            maxCount={1}
            accept=".md,.txt,.json,.yaml,.yml"
            fileList={fileList}
            beforeUpload={handleBeforeUpload}
            onChange={({ fileList: next }) => setFileList(next)}
          >
            <p className="ant-upload-drag-icon">
              <InboxOutlined style={{ color: 'var(--iris)' }} />
            </p>
            <p className="ant-upload-text">点击或拖拽文件到此区域</p>
            <p className="ant-upload-hint">支持 .md / .txt / .json / .yaml，≤ 1MB</p>
          </Upload.Dragger>

          <Button
            type="primary"
            block
            icon={<UploadOutlined />}
            loading={uploading}
            disabled={fileList.length === 0 || docs.length >= MAX_DOCS}
            onClick={() => void handleUpload()}
          >
            上传并向量化入库
          </Button>
        </Space>
      </Drawer>
    </>
  );
}
