import { Space } from 'antd';
import type { ApiSchemas } from '../api/client';

type AiMeta = ApiSchemas['AiMeta'];

export interface AiMetaBadgesProps {
  meta: AiMeta;
}

export function AiMetaBadges({ meta }: AiMetaBadgesProps) {
  return (
    <Space size={6} wrap>
      <span className={meta.cache_hit ? 'pill-pass' : 'pill-info'}>
        {meta.cache_hit ? '⚡ 缓存命中' : '实时推理'}
      </span>
      <span className="pill-indigo font-mono tabular-nums">Token {meta.tokens}</span>
      <span className="pill-info font-mono tabular-nums">耗时 {meta.latency_ms} ms</span>
    </Space>
  );
}
