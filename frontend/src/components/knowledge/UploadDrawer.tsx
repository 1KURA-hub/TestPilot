import { InboxOutlined } from '@ant-design/icons';
import { Alert, App as AntdApp, Button, Drawer, Select, Upload } from 'antd';
import type { UploadFile } from 'antd/es/upload/interface';
import { useEffect, useRef, useState } from 'react';
import { createApiClient } from '../../api/client';
import { RequestError, unwrap } from '../../api/requestErrors';
import { DOC_TYPE_TERMS, describeTerm } from '../../i18n/terms';
import { EmptyState } from '../ui';
import {
  DOCUMENT_EXTENSIONS,
  KNOWLEDGE_ERRORS,
  MAX_DOCUMENT_BYTES,
  MAX_DOCUMENTS,
  type DocType,
} from './knowledgeUtils';

const scopedClient = createApiClient({
  silentStatuses: [401, 403, 404, 409, 413, 415, 422, 429, 502, 503],
});

const TYPE_OPTIONS = Object.entries(DOC_TYPE_TERMS).map(([value, term]) => ({
  value: value as DocType,
  label: term.label,
}));

export function UploadDrawer({
  pid,
  open,
  defaultType,
  count,
  onClose,
  onUploaded,
}: {
  pid: number;
  open: boolean;
  defaultType: DocType;
  /** 已有资料数量；还不知道时为 null */
  count: number | null;
  onClose: () => void;
  onUploaded: (type: DocType) => void;
}) {
  const { message } = AntdApp.useApp();
  const [docType, setDocType] = useState<DocType>(defaultType);
  const [files, setFiles] = useState<UploadFile[]>([]);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    if (!open) return;
    setDocType(defaultType);
    setFiles([]);
    setError(null);
  }, [open, defaultType]);

  const checkFile = (file: File) => {
    const dot = file.name.lastIndexOf('.');
    const extension = dot >= 0 ? file.name.slice(dot).toLowerCase() : '';
    const problem = !DOCUMENT_EXTENSIONS.includes(extension)
      ? `只支持 ${DOCUMENT_EXTENSIONS.join('、')} 文件。`
      : file.size > MAX_DOCUMENT_BYTES
        ? '文件超过 1MB，请拆分后再上传。'
        : null;
    setError(problem);
    return problem ? Upload.LIST_IGNORE : false;
  };

  const upload = async () => {
    const file = files[0]?.originFileObj;
    if (!file || uploading) return;
    const form = new FormData();
    form.append('doc_type', docType);
    form.append('file', file);
    setUploading(true);
    setError(null);
    try {
      await unwrap(
        scopedClient.POST('/api/v1/projects/{pid}/kb/documents', {
          params: { path: { pid } },
          body: { doc_type: docType, file: file.name },
          bodySerializer: () => form,
        }),
        '上传失败，请稍后重试。',
        KNOWLEDGE_ERRORS,
      );
      if (!mountedRef.current) return;
      void message.success(`已上传「${file.name}」`);
      onUploaded(docType);
    } catch (err) {
      if (!mountedRef.current) return;
      setError(err instanceof RequestError ? err.message : '网络异常，文件没有上传，请稍后重试。');
    } finally {
      if (mountedRef.current) setUploading(false);
    }
  };

  const full = count !== null && count >= MAX_DOCUMENTS;

  return (
    <Drawer
      title="上传资料"
      open={open}
      width={440}
      // 上传过程中保持打开，避免看不到结果
      closable={!uploading}
      maskClosable={!uploading}
      keyboard={!uploading}
      onClose={onClose}
      footer={
        full ? null : (
          <Button
            type="primary"
            block
            loading={uploading}
            disabled={files.length === 0}
            onClick={() => void upload()}
          >
            开始上传
          </Button>
        )
      }
    >
      <div className="cx-app ds-portal">
        {full ? (
          <EmptyState
            compact
            title={`资料已达到 ${MAX_DOCUMENTS} 份上限`}
            reason="请先删除不需要的资料，再上传新的。"
          />
        ) : (
          <>
            <div className="ds-field">
              <label className="ds-label" htmlFor="kb-upload-type">
                资料类型
              </label>
              <Select<DocType>
                id="kb-upload-type"
                value={docType}
                options={TYPE_OPTIONS}
                disabled={uploading}
                onChange={setDocType}
              />
              <p className="ds-hint">{describeTerm(DOC_TYPE_TERMS, docType)}</p>
            </div>
            <Upload.Dragger
              maxCount={1}
              accept={DOCUMENT_EXTENSIONS.join(',')}
              fileList={files}
              disabled={uploading}
              beforeUpload={checkFile}
              onChange={({ fileList }) => setFiles(fileList)}
            >
              <p className="ant-upload-drag-icon">
                <InboxOutlined />
              </p>
              <p className="ant-upload-text">点击选择文件，或把文件拖到这里</p>
              <p className="ant-upload-hint">
                支持 {DOCUMENT_EXTENSIONS.join('、')}，不超过 1MB
              </p>
            </Upload.Dragger>
            {error ? <Alert type="error" showIcon message={error} /> : null}
            {count !== null ? (
              <p className="ds-hint">
                已有 {count} 份资料，每个项目最多 {MAX_DOCUMENTS} 份。
              </p>
            ) : null}
          </>
        )}
      </div>
    </Drawer>
  );
}
