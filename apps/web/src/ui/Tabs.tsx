/** Section tabs across the top of a screen. */
export function Tabs<K extends string>(props: {
  label: string;
  tabs: ReadonlyArray<{ key: K; name: string; count?: number }>;
  value: K;
  onChange: (key: K) => void;
}) {
  return (
    <div role="group" aria-label={props.label} className="sorot-tabs">
      {props.tabs.map((tab) => (
        <button key={tab.key} type="button" aria-pressed={props.value === tab.key} onClick={() => props.onChange(tab.key)}>
          {tab.name}
          {tab.count ? <span className="sorot-count">{tab.count}</span> : null}
        </button>
      ))}
    </div>
  );
}
