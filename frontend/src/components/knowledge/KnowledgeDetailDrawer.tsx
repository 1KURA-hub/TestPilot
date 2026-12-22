import { Drawer } from 'antd';
import { useSession } from '../../contexts/SessionContext';
import {
  DOC_TYPE_TERMS,
  formatTechTerm,
  SPEC_SOURCE_TERMS,
  translateTerm,
} from '../../i18n/terms';
import { formatDateTime } from '../symbolUtils';
import { MetaList, StatusBadge, TechDetails } from '../ui';
import { useLast } from '../useLast';
import type { ContentHit, LibraryItem } from './knowledgeUtils';

export type DetailTarget = LibraryItem | { kind: 'hit'; hit: ContentHit };

const metaText = (value: unknown) =>
  typeof value === 'string' || typeof value === 'number' ? String(value) : null;

function DetailBody({ target }: { target: DetailTarget }) {
  const { isReadOnly } = useSession();
  if (target.kind === 'hit') {
    const { hit } = target;
    return (
      <>
        <MetaList
          items={[
            { label: '类型', value: translateTerm(DOC_TYPE_TERMS, hit.docType) },
            {
              label: '相关度',
              value: hit.score === null ? null : `${(hit.score * 100).toFixed(1)}%`,
            },
          ]}
        />
        <section className="kb-section" aria-label="匹配的内容">
          <h3>匹配的内容</h3>
          <pre className="kb-content" tabIndex={0}>
            {hit.content}
          </pre>
          <p className="ds-hint">这里只显示资料中匹配的片段，不是全文。</p>
        </section>
        <TechDetails>
          <MetaList
            dense
            items={[
              { label: '片段编号', value: hit.chunkId, mono: true },
              { label: '资料类型', value: formatTechTerm(DOC_TYPE_TERMS, hit.docType), mono: true },
            ]}
          />
        </TechDetails>
      </>
    );
  }

  if (target.kind === 'spec') {
    const { spec } = target;
    return (
      <>
        <MetaList
          items={[
            { label: '类型', value: '接口定义' },
            { label: '版本', value: spec.version },
            { label: '来源', value: translateTerm(SPEC_SOURCE_TERMS, spec.source) },
            { label: '更新时间', value: formatDateTime(spec.created_at) },
          ]}
        />
        <TechDetails>
          <MetaList
            dense
            columns={1}
            items={[
              { label: '定义编号', value: spec.id, mono: true },
              { label: '来源代码', value: formatTechTerm(SPEC_SOURCE_TERMS, spec.source), mono: true },
              { label: '内容摘要 SHA-256', value: spec.content_hash, mono: true },
            ]}
          />
        </TechDetails>
      </>
    );
  }

  const { document } = target;
  const failed = document.status === 'failed';
  return (
    <>
      <MetaList
        items={[
          { label: '类型', value: translateTerm(DOC_TYPE_TERMS, document.doc_type) },
          { label: '文件名', value: document.source_name },
          { label: '更新时间', value: formatDateTime(document.created_at) },
          {
            label: '状态',
            value: failed ? (
              <StatusBadge status="failed" label="处理失败" />
            ) : (
              <StatusBadge status="passed" label="可以使用" />
            ),
          },
        ]}
      />
      <p className="ds-hint">
        {failed
          ? `这份资料没有处理成功，不能选为参考资料。${isReadOnly ? '' : '请检查文件内容，删除后重新上传。'}`
          : '暂时不能在这里查看全文，可以在知识库顶部搜索其中的内容。'}
      </p>
      <TechDetails>
        <MetaList
          dense
          items={[
            { label: '资料编号', value: document.id, mono: true },
            { label: '资料类型', value: formatTechTerm(DOC_TYPE_TERMS, document.doc_type), mono: true },
            { label: '内容片段数', value: metaText(document.meta.chunks), mono: true },
            { label: '检索模型', value: metaText(document.meta.embedding), mono: true },
          ]}
        />
      </TechDetails>
    </>
  );
}

/** 资料、接口定义与搜索片段的详情 */
export function KnowledgeDetailDrawer({
  target,
  onClose,
}: {
  target: DetailTarget | null;
  onClose: () => void;
}) {
  const content = useLast(target);
  return (
    <Drawer
      title={content ? (content.kind === 'hit' ? content.hit.title : content.name) : '资料详情'}
      width={560}
      open={target !== null}
      onClose={onClose}
      destroyOnHidden
    >
      <div className="cx-app ds-portal">{content ? <DetailBody target={content} /> : null}</div>
    </Drawer>
  );
}
