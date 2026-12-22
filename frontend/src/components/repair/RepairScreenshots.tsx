import { Image } from 'antd';
import { useEffect, useState } from 'react';
import { useSession } from '../../contexts/SessionContext';
import type { RepairEvidence } from '../repairUtils';
import { ActionButton } from '../ui';

type ImageState = 'missing' | 'loading' | 'ready' | 'expired' | 'forbidden' | 'readonly' | 'error';

function PrivateScreenshot({
  runId,
  artifactId,
  label,
  alt,
}: {
  runId: number;
  artifactId: string | null | undefined;
  label: string;
  alt: string;
}) {
  const { isReadOnly } = useSession();
  const [url, setUrl] = useState<string | null>(null);
  const [state, setState] = useState<ImageState>(
    !artifactId ? 'missing' : isReadOnly ? 'readonly' : 'loading',
  );
  const [nonce, setNonce] = useState(0);

  useEffect(() => {
    if (!artifactId) {
      setUrl(null);
      setState('missing');
      return undefined;
    }
    if (isReadOnly) {
      setUrl(null);
      setState('readonly');
      return undefined;
    }

    const controller = new AbortController();
    let objectUrl: string | null = null;
    setState('loading');
    setUrl(null);

    void (async () => {
      try {
        const res = await fetch(
          `/api/v1/runs/${runId}/artifacts/${encodeURIComponent(artifactId)}`,
          { credentials: 'include', signal: controller.signal },
        );
        if (controller.signal.aborted) return;
        if (!res.ok) {
          setState(
            res.status === 410
              ? 'expired'
              : res.status === 403 || res.status === 401
                ? 'forbidden'
                : res.status === 404
                  ? 'missing'
                  : 'error',
          );
          return;
        }
        const blob = await res.blob();
        if (controller.signal.aborted) return;
        objectUrl = URL.createObjectURL(blob);
        setUrl(objectUrl);
        setState('ready');
      } catch {
        if (!controller.signal.aborted) setState('error');
      }
    })();

    return () => {
      controller.abort();
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [runId, artifactId, isReadOnly, nonce]);

  return (
    <div className="rpr-shot">
      <span className="ds-hint">{label}</span>
      {state === 'missing' ? (
        <p className="ds-hint">暂无截图附件</p>
      ) : state === 'readonly' ? (
        <p className="ds-hint">登录后可查看截图</p>
      ) : state === 'loading' ? (
        <p className="ds-hint">正在加载截图…</p>
      ) : state === 'expired' ? (
        <p className="ds-hint">截图已过期，不能再查看</p>
      ) : state === 'forbidden' ? (
        <p className="ds-hint">没有权限查看这张截图</p>
      ) : state === 'error' ? (
        <div className="ds-row">
          <span className="ds-error">截图加载失败</span>
          <ActionButton size="small" onClick={() => setNonce((value) => value + 1)}>
            重试
          </ActionButton>
        </div>
      ) : url ? (
        <Image
          src={url}
          alt={alt}
          style={{ maxWidth: '100%', maxHeight: 200, borderRadius: 6, objectFit: 'contain' }}
        />
      ) : null}
    </div>
  );
}

/** 修复前后的页面截图；两张都没有时不显示 */
export function RepairScreenshots({ runId, evidence }: { runId: number; evidence: RepairEvidence }) {
  if (!evidence.before && !evidence.after) return null;
  return (
    <div className="rpr-shots">
      <PrivateScreenshot
        runId={runId}
        artifactId={evidence.before}
        label="修复前截图"
        alt="修复前截图（before）"
      />
      <PrivateScreenshot
        runId={runId}
        artifactId={evidence.after}
        label="修复后截图"
        alt="修复后截图（after）"
      />
    </div>
  );
}
