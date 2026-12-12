import { useState } from 'react';
import { ChevronDown, ChevronsLeft, ChevronsRight } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';

export type DesktopItem = { id: string; label: string; icon: LucideIcon; image?: string; onSelect: () => void };
export type DesktopGroup = { label: string; icon: LucideIcon; items: DesktopItem[] };

export function DesktopNavigation({ home, setup, groups, current, collapsed, onCollapse }: {
  home: DesktopItem; setup?: DesktopItem; groups: DesktopGroup[]; current: string; collapsed: boolean; onCollapse: () => void;
}) {
  const [closed, setClosed] = useState<string[]>(['Resources', 'Admin']);
  function item({ id, label, icon: Icon, image, onSelect }: DesktopItem, nested = false) {
    return <button key={id} type="button" className={`desktop-nav-item ${nested ? 'desktop-nav-child' : image ? 'desktop-nav-setup' : 'desktop-nav-home'}`}
      aria-label={collapsed ? label : undefined} aria-current={current === id ? 'page' : undefined} onClick={onSelect} title={collapsed ? label : undefined}>
      {!nested && (image ? <img src={image} alt="" width={21} height={21} /> : <Icon size={18} aria-hidden="true" />)}<span>{label}</span>
    </button>;
  }
  return <nav className="desktop-navigation" aria-label="Workspace">
    {item(home)}
    {setup && item(setup)}
    {groups.map(({ label, icon: Icon, items }, index) => {
      if (!items.length) return null;
      const active = items.some(entry => entry.id === current);
      const expanded = !closed.includes(label);
      return <div key={label} className="desktop-nav-group">
        <button type="button" className="desktop-nav-item desktop-nav-heading" data-active={active && (!expanded || collapsed) ? 'true' : undefined} title={collapsed ? label : undefined} aria-label={collapsed ? label : undefined}
          aria-expanded={!collapsed && expanded} aria-controls={`desktop-nav-group-${index}`}
          onClick={() => collapsed ? (onCollapse(), setClosed(value => value.filter(entry => entry !== label))) : setClosed(value => value.includes(label) ? value.filter(entry => entry !== label) : [...value, label])}>
          <Icon size={18} aria-hidden="true" /><span>{label}</span><ChevronDown size={15} className={expanded ? 'desktop-nav-chevron open' : 'desktop-nav-chevron'} aria-hidden="true" />
        </button>
        <div id={`desktop-nav-group-${index}`} hidden={collapsed || !expanded}>{items.map(entry => item(entry, true))}</div>
      </div>;
    })}
  </nav>;
}

export function DesktopCollapse({ collapsed, onClick }: { collapsed: boolean; onClick: () => void }) {
  const Icon = collapsed ? ChevronsRight : ChevronsLeft;
  const label = collapsed ? 'Expand sidebar' : 'Collapse sidebar';
  return <button type="button" className="desktop-collapse" aria-label={label} title={label} onClick={onClick}><Icon size={20} /></button>;
}
