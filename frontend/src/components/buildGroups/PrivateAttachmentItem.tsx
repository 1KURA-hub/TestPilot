import { Image } from 'antd';
import { useCallback, useEffect, useRef, useState } from 'react';
import { StudioIcon } from '../StudioIcon';

export interface PrivateAttachmentItemProps {
  runId: number;
  artifactId: string;
  fileName: string;
  compact?: boolean;
}

type PreviewKind = 'text' | 'image' | 'download';

function getPreviewKind(fileName: string): PreviewKind {
  const lower = fileName.toLowerCase();
  if (lower.endsWith('.md')) return 'text';
  if (
    lower.endsWith('.png') ||
    lower.endsWith('.jpg') ||
    lower.endsWith('.jpeg') ||
    lower.endsWith('.webp')
  ) {
    return 'image';
  }
  return 'download';
}

function getBaseName(filePath: string): string {
  const parts = filePath.split('/');
  return parts[parts.length - 1] || filePath;
}

export function PrivateAttachmentItem({
  runId,
  artifactId,
  fileName,
  compact = false,
}: PrivateAttachmentItemProps) {
  const kind = getPreviewKind(fileName);
  const displayName = getBaseName(fileName);
  const [expanded, setExpanded] = useState(false);
  const [state, setState] = useState<
    'idle' | 'loading' | 'ready' | 'unauthorized' | 'forbidden' | 'missing' | 'expired' | 'error'
  >('idle');
  const [textContent, setTextContent] = useState<string | null>(null);
  const [imageUrl, setImageUrl] = useState<string | null>(null);
  const [downloading, setDownloading] = useState(false);

  const abortRef = useRef<AbortController | null>(null);
  const objectUrlRef = useRef<string | null>(null);

  const cleanupUrl = useCallback(() => {
    if (objectUrlRef.current) {
      URL.revokeObjectURL(objectUrlRef.current);
      objectUrlRef.current = null;
    }
  }, []);

  useEffect(() => {
    return () => {
      abortRef.current?.abort();
      cleanupUrl();
    };
  }, [cleanupUrl]);

  useEffect(() => {
    abortRef.current?.abort();
    cleanupUrl();
    setExpanded(false);
    setState('idle');
    setTextContent(null);
    setImageUrl(null);
  }, [runId, artifactId, cleanupUrl]);

  const artifactUrl = `/api/v1/runs/${runId}/artifacts/${encodeURIComponent(artifactId)}`;

  const handleStatusError = (status: number): boolean => {
    if (status === 401) {
      setState('unauthorized');
      return true;
    }
    if (status === 403) {
      setState('forbidden');
      return true;
    }
    if (status === 404) {
      setState('missing');
      return true;
    }
    if (status === 410) {
      setState('expired');
      return true;
    }
    return false;
  };

  const fetchPreview = useCallback(async () => {
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    setState('loading');
    try {
      const res = await fetch(artifactUrl, {
        credentials: 'include',
        signal: controller.signal,
      });
      if (controller.signal.aborted) return;
      if (handleStatusError(res.status)) return;
      if (!res.ok) {
        setState('error');
        return;
      }
      if (kind === 'text') {
        const text = await res.text();
        if (controller.signal.aborted) return;
        setTextContent(text);
        setState('ready');
      } else if (kind === 'image') {
        const blob = await res.blob();
        if (controller.signal.aborted) return;
        cleanupUrl();
        const url = URL.createObjectURL(blob);
        objectUrlRef.current = url;
        setImageUrl(url);
        setState('ready');
      }
    } catch (err) {
      if (controller.signal.aborted || (err instanceof DOMException && err.name === 'AbortError')) {
        return;
      }
      setState('error');
    }
  }, [artifactUrl, kind, cleanupUrl]);

  const handleTogglePreview = () => {
    if (expanded) {
      setExpanded(false);
      return;
    }
    setExpanded(true);
    if (state === 'idle' || state === 'error') {
      void fetchPreview();
    }
  };

  const handleDownload = async () => {
    if (downloading) return;
    setDownloading(true);
    try {
      const res = await fetch(artifactUrl, { credentials: 'include' });
      if (handleStatusError(res.status)) {
        setExpanded(true);
        return;
      }
      if (!res.ok) {
        setState('error');
        setExpanded(true);
        return;
      }
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = displayName;
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      URL.revokeObjectURL(url);
    } catch {
      setState('error');
      setExpanded(true);
    } finally {
      setDownloading(false);
    }
  };

  const statusErrorMessage =
    state === 'unauthorized'
      ? '需登录项目会话访问私有附件（401）'
      : state === 'forbidden'
        ? '无权限访问该私有附件（403）'
        : state === 'missing'
          ? '附件不存在（404）'
          : state === 'expired'
            ? '附件已过期清理（410）'
            : state === 'error'
              ? '附件加载失败，请重试'
              : null;

  return (
    <div
      style={{
        border: '1px solid var(--border-subtle)',
        background: 'var(--bg-inset)',
        borderRadius: 6,
        padding: compact ? '6px 10px' : '10px 12px',
        display: 'flex',
        flexDirection: 'column',
        gap: 6,
      }}
    >
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 8,
          flexWrap: 'wrap',
        }}
      >
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: 8,
            minWidth: 0,
            flex: 1,
          }}
        >
          <StudioIcon name="doc" size={compact ? 13 : 15} />
          <span
            className="font-mono"
            style={{
              fontSize: compact ? 11.5 : 12.5,
              color: 'var(--text-primary)',
              overflow: 'hidden',
              textOverflow: 'ellipsis',
              whiteSpace: 'nowrap',
            }}
            title={fileName}
          >
            {compact ? displayName : fileName}
          </span>
          <span className="pill-info font-mono" style={{ fontSize: 10.5 }}>
            私有
          </span>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexShrink: 0 }}>
          {kind !== 'download' ? (
            <button
              type="button"
              className="btn mini"
              style={{
                padding: '2px 8px',
                borderRadius: 6,
                border: '1px solid var(--border-subtle)',
                background: 'var(--bg-card)',
                color: 'var(--text-primary)',
                fontSize: 11.5,
                cursor: 'pointer',
              }}
              onClick={handleTogglePreview}
            >
              {expanded ? '收起预览' : '预览附件'}
            </button>
          ) : null}
          <button
            type="button"
            className="btn mini"
            disabled={downloading}
            style={{
              padding: '2px 8px',
              borderRadius: 6,
              border: '1px solid var(--border-subtle)',
              background: 'var(--bg-card)',
              color: 'var(--text-primary)',
              fontSize: 11.5,
              cursor: downloading ? 'default' : 'pointer',
              opacity: downloading ? 0.6 : 1,
            }}
            onClick={() => void handleDownload()}
          >
            {downloading ? '下载中...' : '下载'}
          </button>
        </div>
      </div>

      {expanded && state === 'loading' ? (
        <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>
          正在通过项目会话加载私有附件...
        </div>
      ) : null}

      {expanded && statusErrorMessage ? (
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
          <span
            style={{
              fontSize: 12,
              color: state === 'expired' ? 'var(--heal-fg)' : 'var(--fail-fg)',
            }}
          >
            {statusErrorMessage}
          </span>
          {state === 'error' ? (
            <button
              type="button"
              className="btn mini"
              style={{
                padding: '2px 8px',
                borderRadius: 6,
                border: '1px solid var(--border-subtle)',
                background: 'var(--bg-card)',
                color: 'var(--text-primary)',
                fontSize: 11.5,
                cursor: 'pointer',
              }}
              onClick={() => void fetchPreview()}
            >
              重试
            </button>
          ) : null}
        </div>
      ) : null}

      {expanded && state === 'ready' && kind === 'text' && textContent !== null ? (
        <pre
          className="aitp-code-block"
          style={{ margin: 0, maxHeight: 280, overflow: 'auto', fontSize: 12 }}
        >
          {textContent || '（空附件）'}
        </pre>
      ) : null}

      {expanded && state === 'ready' && kind === 'image' && imageUrl ? (
        <div>
          <Image
            src={imageUrl}
            alt={displayName}
            style={{ maxWidth: '100%', maxHeight: 240, borderRadius: 4, objectFit: 'contain' }}
          />
        </div>
      ) : null}
    </div>
  );
}
