"use client";

// Menu déroulant avec recherche : on peut taper (nom, référence, code-barres)
// ou ouvrir la liste complète et choisir. S'emploie comme un <select> : mêmes
// <option> en enfants ; `data-search` ajoute des mots-clés de recherche.

import { Children, isValidElement, useEffect, useId, useMemo, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { ChevronDown } from "lucide-react";

interface Option { value: string; label: string; search: string }

const normalize = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
const MAX_SHOWN = 300;

function readOptions(children: ReactNode): Option[] {
  return Children.toArray(children).flatMap((child) => {
    if (!isValidElement<{ value?: string; children?: ReactNode; "data-search"?: string | null }>(child)) return [];
    const label = Children.toArray(child.props.children).join("");
    return [{ value: String(child.props.value ?? ""), label, search: normalize(`${label} ${child.props["data-search"] ?? ""}`) }];
  });
}

export function ComboSelect(props: {
  children: ReactNode;
  value?: string;
  defaultValue?: string;
  onChange?: (e: { target: { value: string } }) => void;
  name?: string;
  required?: boolean;
  style?: CSSProperties;
  "aria-label"?: string;
}) {
  const options = useMemo(() => readOptions(props.children), [props.children]);
  const [inner, setInner] = useState(props.defaultValue ?? options[0]?.value ?? "");
  const value = props.value ?? inner;
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLUListElement>(null);
  const listId = useId();

  const selected = options.find((o) => o.value === value);
  // L'option vide (« Choisir… », « Tous les articles ») sert de texte d'attente.
  const emptyLabel = options.find((o) => o.value === "")?.label;
  const words = normalize(query).split(/\s+/).filter(Boolean);
  const matches = options.filter((o) => words.every((w) => o.search.includes(w)));
  const shown = matches.slice(0, MAX_SHOWN);

  function choose(next: string) {
    setInner(next);
    props.onChange?.({ target: { value: next } });
    setOpen(false);
    setQuery("");
  }

  function show() {
    if (open) return;
    setQuery("");
    setActive(Math.max(0, options.findIndex((o) => o.value === value)));
    setOpen(true);
  }

  // La liste s'affiche au premier plan (popover) : jamais coupée par un tableau ou une fenêtre.
  useEffect(() => {
    const list = listRef.current;
    const input = inputRef.current;
    if (!open || !list || !input) return;
    list.showPopover?.();
    const place = () => {
      const box = input.getBoundingClientRect();
      const below = window.innerHeight - box.bottom - 12;
      const up = below < 220 && box.top > below;
      const width = Math.min(Math.max(box.width, 280), window.innerWidth - 16);
      list.style.width = `${width}px`;
      list.style.left = `${Math.max(8, Math.min(box.left, window.innerWidth - width - 8))}px`;
      list.style.maxHeight = `${Math.min(320, up ? box.top - 12 : below)}px`;
      list.style.top = up ? "auto" : `${box.bottom + 4}px`;
      list.style.bottom = up ? `${window.innerHeight - box.top + 4}px` : "auto";
    };
    place();
    window.addEventListener("resize", place);
    window.addEventListener("scroll", place, true);
    return () => {
      window.removeEventListener("resize", place);
      window.removeEventListener("scroll", place, true);
    };
  }, [open]);

  useEffect(() => {
    if (open) listRef.current?.querySelector<HTMLElement>("[data-active='true']")?.scrollIntoView({ block: "nearest" });
  }, [open, active]);

  return (
    <span className="combo">
      {props.name && <input type="hidden" name={props.name} value={value} />}
      <input
        ref={inputRef}
        type="text"
        role="combobox"
        aria-expanded={open}
        aria-controls={listId}
        aria-label={props["aria-label"]}
        autoComplete="off"
        required={props.required && !value}
        style={{ ...props.style, width: "100%", paddingRight: 30, textOverflow: "ellipsis" }}
        value={open ? query : value ? selected?.label ?? "" : ""}
        placeholder={open && value ? selected?.label : emptyLabel ?? "Rechercher…"}
        onClick={show}
        onChange={(e) => { setQuery(e.target.value); setActive(0); setOpen(true); }}
        onBlur={() => setOpen(false)}
        onKeyDown={(e) => {
          if (e.key === "ArrowDown" || e.key === "ArrowUp") {
            e.preventDefault();
            if (!open) return show();
            setActive((a) => Math.max(0, Math.min(shown.length - 1, a + (e.key === "ArrowDown" ? 1 : -1))));
          } else if (e.key === "Enter" && open) {
            e.preventDefault();
            if (shown[active]) choose(shown[active].value);
          } else if (e.key === "Escape" && open) {
            e.preventDefault();
            e.stopPropagation();
            setOpen(false);
          }
        }}
      />
      <button
        type="button"
        tabIndex={-1}
        className="combo-toggle"
        aria-label="Afficher la liste"
        onMouseDown={(e) => e.preventDefault()}
        onClick={(e) => {
          e.preventDefault();
          if (open) return setOpen(false);
          inputRef.current?.focus();
          show();
        }}
      >
        <ChevronDown size={14} />
      </button>
      {open && (
        <ul ref={listRef} id={listId} role="listbox" popover="manual" className="combo-list" onMouseDown={(e) => e.preventDefault()} onClick={(e) => e.preventDefault()}>
          {shown.map((o, i) => (
            <li key={o.value} role="option" aria-selected={o.value === value} data-active={i === active} onMouseEnter={() => setActive(i)} onClick={() => choose(o.value)}>
              {o.label}
            </li>
          ))}
          {shown.length === 0 && <li className="combo-note">Aucun résultat pour « {query} ».</li>}
          {matches.length > shown.length && <li className="combo-note">{matches.length - shown.length} autre(s) : tapez pour affiner.</li>}
        </ul>
      )}
    </span>
  );
}
