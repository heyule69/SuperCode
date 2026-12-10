export function SettingsLoading({ label = '正在加载设置…' }: { label?: string }) {
  return <div className="settings-loading" role="status" aria-live="polite" aria-busy="true">
    <span>{label}</span><div className="settings-skeleton" aria-hidden="true"><i/><i/><i/></div>
  </div>;
}
