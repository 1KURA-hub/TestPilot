import type { ApiSchemas } from '../../api/client';
import {
  CLEANUP_STATUS_TERMS,
  describeTerm,
  FIXTURE_SCOPE_TERMS,
  formatTechTerm,
  FRAMEWORK_TERMS,
  PROVENANCE_TERMS,
  SYMBOL_KIND_TERMS,
  translateTerm,
} from '../../i18n/terms';
import { formatSignature, parseParameters, safeGithubUrl } from '../symbolUtils';
import { MetaList, TechDetails } from '../ui';

type Entry = ApiSchemas['Entry'];

/** 清理效果没有得到证明的状态，使用前需要人工处理 */
const CLEANUP_RISKS: ReadonlySet<string> = new Set(['unknown', 'residue', 'failed']);

/** CI 提供了用例清单，但清单中没有这条用例 */
const isUncollected = (symbol: Entry) =>
  symbol.kind === 'test' && symbol.collected === true && !symbol.instances?.length;

function NameList({ values }: { values: readonly string[] | undefined }) {
  if (!values?.length) return <span className="ds-hint">未识别到</span>;
  return <span className="kb-mono">{values.join('、')}</span>;
}

/** 需要处理的问题：清理未确认、文件移动、无法识别的依赖 */
export function SymbolWarnings({ symbol }: { symbol: Entry }) {
  const cleanup = symbol.cleanup_status ?? 'unknown';
  const unresolved = symbol.unresolved ?? [];
  const warnings: Array<{ title: string; detail: string; names?: string[] }> = [];
  if (CLEANUP_RISKS.has(cleanup)) {
    warnings.push({
      title: translateTerm(CLEANUP_STATUS_TERMS, cleanup),
      detail: describeTerm(CLEANUP_STATUS_TERMS, cleanup) ?? '',
    });
  }
  if (symbol.needs_review) {
    warnings.push({
      title: '请确认是不是原来的用例',
      detail: '更早的版本中有同名用例，它可能被移动过，或者删除后又重新添加。',
    });
  }
  if (isUncollected(symbol)) {
    warnings.push({
      title: 'CI 没有收集到这条用例',
      detail: '代码中有这条用例，但 CI 的用例清单里没有它，执行测试时会被跳过。请检查文件位置和命名是否符合收集规则。',
    });
  }
  if (unresolved.length > 0) {
    warnings.push({
      title: `有 ${unresolved.length} 处依赖无法识别`,
      detail: '智能回归可能因此无法准确判断影响范围，请在代码中确认：',
      names: unresolved,
    });
  }
  if (warnings.length === 0) return null;
  return (
    <section className="ds-issues" aria-label="需要处理">
      {warnings.map((item) => (
        <div key={item.title} className="ds-field" style={{ gap: 4 }}>
          <span className="ds-issue-title">{item.title}</span>
          <p className="ds-hint">
            {item.detail}
            {item.names ? <span className="kb-mono">{item.names.join('、')}</span> : null}
          </p>
        </div>
      ))}
    </section>
  );
}

/** 签名、参数与源码位置 */
export function SymbolBasics({ symbol }: { symbol: Entry }) {
  const signature = formatSignature(symbol);
  const parameters = parseParameters(symbol.kind, symbol.signature);
  const sourceUrl = safeGithubUrl(symbol.source_url);
  return (
    <section className="kb-section" aria-label="基本信息">
      {signature ? (
        <div className="ds-field">
          <span className="ui-meta-label">签名</span>
          <code className="kb-code">{signature}</code>
        </div>
      ) : null}
      <MetaList
        items={[
          {
            label: '参数',
            value:
              parameters === null ? null : parameters.length === 0 ? (
                '无'
              ) : (
                <ul className="kb-params">
                  {parameters.map(([name, type], index) => (
                    <li key={index}>
                      <span className="kb-mono" style={{ color: 'var(--text-primary)' }}>
                        {name}
                      </span>
                      {type ? <span className="kb-mono">{type}</span> : null}
                    </li>
                  ))}
                </ul>
              ),
          },
          {
            label: '生效范围',
            value: symbol.fixture_scope
              ? translateTerm(FIXTURE_SCOPE_TERMS, symbol.fixture_scope)
              : null,
          },
          {
            label: '参数化',
            // 没有收集清单时实例数未知，不能显示为 0
            value: !symbol.parameterized
              ? null
              : symbol.instances?.length
                ? `共 ${symbol.instances.length} 个执行实例`
                : '是，执行实例数未知',
          },
        ]}
      />
      <MetaList
        columns={1}
        items={[
          {
            label: '源码位置',
            value: (
              <span className="ds-row">
                <span className="kb-mono" style={{ color: 'var(--text-primary)' }}>
                  {symbol.path}:{symbol.line}
                </span>
                {sourceUrl ? (
                  <a href={sourceUrl} target="_blank" rel="noopener noreferrer">
                    查看源码
                  </a>
                ) : null}
              </span>
            ),
          },
        ]}
      />
      {sourceUrl ? <p className="ds-hint">私有仓库的源码需要有对应的 GitHub 权限才能打开。</p> : null}
    </section>
  );
}

/** 数据准备与清理 */
export function SymbolCleanup({ symbol }: { symbol: Entry }) {
  const cleanup = symbol.cleanup_status ?? 'unknown';
  const risky = CLEANUP_RISKS.has(cleanup);
  return (
    <section className="kb-section" aria-label="数据准备与清理">
      <h3>数据准备与清理</h3>
      <MetaList
        dense
        items={[
          { label: '准备步骤', value: <NameList values={symbol.setup} /> },
          { label: '使用的资源', value: <NameList values={symbol.resources} /> },
          { label: '清理步骤', value: <NameList values={symbol.cleanup} /> },
          {
            label: '清理结果',
            value: risky
              ? translateTerm(CLEANUP_STATUS_TERMS, cleanup)
              : `${translateTerm(CLEANUP_STATUS_TERMS, cleanup)}。${describeTerm(CLEANUP_STATUS_TERMS, cleanup) ?? ''}`,
          },
        ]}
      />
    </section>
  );
}

/** 版本、识别方式与内部编号 */
export function SymbolTechDetails({
  symbol,
  notes,
}: {
  symbol: Entry;
  notes: ApiSchemas['Annotation'][];
}) {
  const check = symbol.cleanup_check;
  return (
    <TechDetails>
      <MetaList
        dense
        columns={1}
        items={[
          { label: '版本 SHA', value: symbol.commit_sha, mono: true },
          { label: 'PR', value: symbol.pr_number > 0 ? `#${symbol.pr_number}` : null, mono: true },
          { label: '测试框架', value: formatTechTerm(FRAMEWORK_TERMS, symbol.framework), mono: true },
          { label: '测试目录', value: symbol.root, mono: true },
          { label: '资源类型', value: formatTechTerm(SYMBOL_KIND_TERMS, symbol.kind), mono: true },
          {
            label: '识别方式',
            value: isUncollected(symbol)
              ? 'CI 收集清单中没有这条用例（collection）'
              : formatTechTerm(PROVENANCE_TERMS, symbol.evidence ?? 'static'),
            mono: true,
          },
          { label: '代码作用域', value: symbol.scope, mono: true },
          {
            label: '夹具作用域',
            value: symbol.fixture_scope
              ? formatTechTerm(FIXTURE_SCOPE_TERMS, symbol.fixture_scope)
              : null,
            mono: true,
          },
          {
            label: '清理状态',
            value: formatTechTerm(CLEANUP_STATUS_TERMS, symbol.cleanup_status ?? 'unknown'),
            mono: true,
          },
          {
            label: '清理验证记录',
            value: check
              ? `${formatTechTerm(CLEANUP_STATUS_TERMS, check.result)} · Run #${check.run_number}（第 ${check.attempt} 次） · sha256:${check.artifact_sha256}`
              : null,
            mono: true,
          },
          { label: '用例 ID', value: symbol.test_id, mono: true },
          { label: '资源编号 sid', value: symbol.sid, mono: true },
          { label: '内容摘要 SHA-256', value: symbol.content_hash, mono: true },
          { label: '团队约定编号', value: notes.map((note) => `#${note.id}`).join('、'), mono: true },
        ]}
      />
    </TechDetails>
  );
}
