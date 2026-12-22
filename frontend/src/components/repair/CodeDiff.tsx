function lineClass(line: string): string {
  if (line.startsWith('@@') || line.startsWith('+++') || line.startsWith('---')) {
    return 'rpr-diff-line rpr-diff-line--meta';
  }
  if (line.startsWith('+')) return 'rpr-diff-line rpr-diff-line--add';
  if (line.startsWith('-')) return 'rpr-diff-line rpr-diff-line--del';
  return 'rpr-diff-line';
}

/** 只读的代码差异，内容按纯文本显示。可以横向滚动，所以需要能用键盘聚焦。 */
export function CodeDiff({ diff }: { diff: string }) {
  return (
    <div className="rpr-diff" tabIndex={0} role="group" aria-label="代码改动">
      <div className="rpr-diff-body">
        {diff.replace(/\n$/, '').split('\n').map((line, index) => (
          <div key={index} className={lineClass(line)}>
            {line || ' '}
          </div>
        ))}
      </div>
    </div>
  );
}
