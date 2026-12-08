import { useState } from 'react';
import { Check, Plus, X } from 'lucide-react';

interface GroupSelectProps {
  value: string;
  groups: string[];
  onChange: (value: string) => void;
  onAddGroup: (groupName: string) => void;
  emptyLabel?: string;
  placeholder?: string;
}

const ADD_NEW_VALUE = '__netmatrix_add_new_group__';

export function GroupSelect({
  value,
  groups,
  onChange,
  onAddGroup,
  emptyLabel = '— Без группы —',
  placeholder = 'Название новой группы',
}: GroupSelectProps) {
  const [adding, setAdding] = useState(false);
  const [draft, setDraft] = useState('');

  const trimmedValue = value.trim();
  const options =
    trimmedValue && !groups.includes(trimmedValue) ? [trimmedValue, ...groups] : groups;

  const commitNewGroup = () => {
    const clean = draft.trim();
    if (!clean) return;
    onAddGroup(clean);
    onChange(clean);
    setDraft('');
    setAdding(false);
  };

  if (adding) {
    return (
      <div className="flex items-center gap-1.5">
        <input
          type="text"
          autoFocus
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              commitNewGroup();
            } else if (e.key === 'Escape') {
              e.preventDefault();
              setAdding(false);
              setDraft('');
            }
          }}
          placeholder={placeholder}
          className="w-full min-w-0 rounded-lg border border-indigo-400 dark:border-indigo-600 bg-white dark:bg-slate-800 px-3 py-2 text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:border-indigo-500 focus:outline-none"
        />
        <button
          type="button"
          onClick={commitNewGroup}
          disabled={!draft.trim()}
          title="Добавить группу"
          className="inline-flex items-center justify-center rounded-lg bg-emerald-600 p-2 text-white hover:bg-emerald-500 disabled:opacity-40 cursor-pointer shrink-0"
        >
          <Check className="w-4 h-4" />
        </button>
        <button
          type="button"
          onClick={() => {
            setAdding(false);
            setDraft('');
          }}
          title="Отмена"
          className="inline-flex items-center justify-center rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 p-2 text-slate-500 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-700 cursor-pointer shrink-0"
        >
          <X className="w-4 h-4" />
        </button>
      </div>
    );
  }

  return (
    <div className="flex items-center gap-1.5">
      <select
        value={trimmedValue}
        onChange={(e) => {
          if (e.target.value === ADD_NEW_VALUE) {
            setAdding(true);
            setDraft('');
            return;
          }
          onChange(e.target.value);
        }}
        className="w-full min-w-0 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-2.5 py-2 text-sm text-slate-900 dark:text-slate-100 focus:border-indigo-500 focus:outline-none"
      >
        <option value="">{emptyLabel}</option>
        {options.map((g) => (
          <option key={g} value={g}>
            {g}
          </option>
        ))}
        <option value={ADD_NEW_VALUE}>+ Добавить новую группу...</option>
      </select>
      <button
        type="button"
        onClick={() => {
          setAdding(true);
          setDraft('');
        }}
        title="Добавить новую группу"
        className="inline-flex items-center justify-center rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 p-2 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-700 cursor-pointer shrink-0"
      >
        <Plus className="w-4 h-4" />
      </button>
    </div>
  );
}
