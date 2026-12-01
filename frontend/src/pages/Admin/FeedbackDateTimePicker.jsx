import { useEffect, useRef, useState } from 'react';
import { Popover, PopoverButton, PopoverPanel } from '@headlessui/react';
import { CalendarDays, ChevronLeft, ChevronRight } from 'lucide-react';
import { enUS, vi } from 'date-fns/locale';
import { addDays, addMonths, endOfWeek, format, isSameDay, isSameMonth, startOfMonth, startOfWeek } from 'date-fns';
import '../../components/Admin/adminDateTimePicker.css';
import './feedbackDateTimePicker.css';

const vietnamNow = () => new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Ho_Chi_Minh', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date()).replace(' ', 'T');

function TimeColumn({ label, options, value, onChange }) {
  const active = useRef(null);
  useEffect(() => { active.current?.scrollIntoView?.({ block: 'nearest' }); }, [value]);
  return <div className="admin-datetime-column">
    <span className="admin-datetime-column-label">{label}</span>
    <div role="listbox" aria-label={label}>
      {options.map((option, index) => <button type="button" role="option" aria-selected={option === value}
        ref={option === value ? active : undefined} tabIndex={option === value ? 0 : -1} key={option}
        onClick={() => onChange(option)} onKeyDown={event => {
          const offset = event.key === 'ArrowDown' ? 1 : event.key === 'ArrowUp' ? -1 : 0;
          if (offset) {
            event.preventDefault();
            onChange(options[(index + offset + options.length) % options.length]);
            requestAnimationFrame(() => active.current?.focus({ preventScroll: true }));
          }
        }}>{option}</button>)}
    </div>
  </div>;
}

function Calendar({ value, onChange, label, close, language, nowValue }) {
  const localize = (en, vn) => language === 'vi' ? vn : en;
  const locale = language === 'vi' ? vi : enUS;
  const selected = value ? new Date(value) : nowValue ? new Date(nowValue()) : new Date();
  const [month, setMonth] = useState(() => startOfMonth(selected));
  const [focused, setFocused] = useState(selected);
  const cells = useRef(new Map());
  const first = startOfWeek(startOfMonth(month), { weekStartsOn: 1 });
  const update = (date) => onChange(format(date, "yyyy-MM-dd'T'HH:mm"));
  const move = (date) => {
    setFocused(date);
    setMonth(startOfMonth(date));
    requestAnimationFrame(() => cells.current.get(format(date, 'yyyy-MM-dd'))?.focus());
  };
  const onKeyDown = (event, date) => {
    const next = {
      ArrowLeft: () => addDays(date, -1), ArrowRight: () => addDays(date, 1),
      ArrowUp: () => addDays(date, -7), ArrowDown: () => addDays(date, 7),
      Home: () => startOfWeek(date, { weekStartsOn: 1 }), End: () => endOfWeek(date, { weekStartsOn: 1 }),
      PageUp: () => addMonths(date, -1), PageDown: () => addMonths(date, 1),
    }[event.key];
    if (next) { event.preventDefault(); move(next()); }
  };
  return <PopoverPanel portal focus anchor={{ to: 'bottom start', gap: 8, padding: 12 }} className="admin-datetime-panel feedback-datetime-panel" role="dialog" aria-label={label}>
    <div className="admin-datetime-content">
    <section className="admin-datetime-calendar" aria-label={localize("Date", "Ng\u00e0y")}>
    <header>
      <button type="button" aria-label={localize("Previous month", "Th\u00e1ng tr\u01b0\u1edbc")} onClick={() => move(addMonths(focused, -1))}><ChevronLeft size={18} /></button>
      <h3 aria-live="polite">{format(month, 'MMMM yyyy', { locale })}</h3>
      <button type="button" aria-label={localize("Next month", "Th\u00e1ng sau")} onClick={() => move(addMonths(focused, 1))}><ChevronRight size={18} /></button>
    </header>
    <div className="admin-datetime-days" role="grid" aria-label={format(month, 'MMMM yyyy', { locale })}>
      <div role="row" className="admin-datetime-weekdays">{(language === 'vi' ? ['T2', 'T3', 'T4', 'T5', 'T6', 'T7', 'CN'] : ['Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa', 'Su']).map(day => <span role="columnheader" key={day}>{day}</span>)}</div>
      {Array.from({ length: 6 }, (_, week) => <div role="row" className="admin-datetime-week" key={week}>
        {Array.from({ length: 7 }, (_, day) => {
          const date = addDays(first, week * 7 + day);
          const key = format(date, 'yyyy-MM-dd');
          return <div role="gridcell" aria-selected={isSameDay(date, selected)} key={key}>
            <button type="button" ref={el => { if (el) cells.current.set(key, el); else cells.current.delete(key); }}
              tabIndex={isSameDay(date, focused) ? 0 : -1} data-selected={isSameDay(date, selected)} data-outside={!isSameMonth(date, month)}
              aria-current={isSameDay(date, new Date(vietnamNow())) ? 'date' : undefined} aria-label={format(date, 'EEEE, MMMM d, yyyy', { locale })}
              onKeyDown={event => onKeyDown(event, date)} onClick={() => {
                date.setHours(selected.getHours(), selected.getMinutes(), 0, 0);
                update(date); setFocused(date); setMonth(startOfMonth(date));
              }}>{format(date, 'd')}</button>
          </div>;
        })}
      </div>)}
    </div>
    </section>
    <section className="admin-datetime-time" aria-label={localize("Time", "Gi\u1edd")}>
      <TimeColumn label={localize("Hour", "Gi\u1edd")} options={Array.from({ length: 24 }, (_, n) => String(n).padStart(2, '0'))}
        value={String(selected.getHours()).padStart(2, '0')} onChange={hour => {
          const date = new Date(selected); date.setHours(Number(hour)); update(date);
        }} />
      <TimeColumn label={localize("Min", "Ph\u00fat")} options={Array.from({ length: 60 }, (_, n) => String(n).padStart(2, '0'))}
        value={String(selected.getMinutes()).padStart(2, '0')} onChange={minute => {
          const date = new Date(selected); date.setMinutes(Number(minute)); update(date);
        }} />
    </section>
    </div>
    <footer><button type="button" onClick={() => { const now = nowValue ? new Date(nowValue()) : new Date(); update(now); move(now); }}>{localize("Now", "B\u00e2y gi\u1edd")}</button><button type="button" onClick={() => close()}>{localize("Done", "Xong")}</button></footer>
  </PopoverPanel>;
}

export default function FeedbackDateTimePicker({ value, onChange, label, language = 'en' }) {
  return <Popover className="admin-datetime feedback-datetime">
    {({ open, close }) => <>
      <PopoverButton type="button" className="admin-datetime-trigger" aria-label={label}>
        <CalendarDays size={18} aria-hidden="true" />
        <span>{value ? format(new Date(value), 'dd/MM/yyyy HH:mm') : 'DD/MM/YYYY HH:mm'}</span>
      </PopoverButton>
      {open && <Calendar value={value} onChange={onChange} label={label} close={close} language={language} nowValue={vietnamNow} />}
    </>}
  </Popover>;
}
