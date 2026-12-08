---
name: ui-components
description: >
  UI component and styling guidelines for this project. Use whenever building or modifying UI —
  covers shadcn-vue component usage, TailwindCSS patterns, responsive design requirements,
  and component composition rules. Also covers v-model binding patterns for Reka UI-based components.
allowed-tools: Bash, Read, Edit, Write, Glob, Grep
---

# UI Component & Styling Guidelines

These are the UI and styling standards for this project. Apply them whenever building or
modifying user-facing components.

## Responsive Design

- Unless specifically directed otherwise, ALWAYS build UI that's responsive to desktop, tablet, and mobile phone sized screens.
- If you write UI components that utilize desktop UX patterns (like Dialogs) ALWAYS provide a phone pattern (like a Sheet) that is used on smaller screens.

## Page Layout & Width

- Pages fill the full width of the layout's content area. The app layout
  (`src/layouts/`) already provides the page padding, so a page's root element
  should be a plain full-width container (see `src/pages/HomePage.vue`).
- NEVER wrap a page in `mx-auto` + `max-w-*` (e.g. `max-w-3xl`) to center a
  narrow column. This makes the rendered width unstable — it collapses to the
  widest element on the page and shifts as content changes. Only build a
  centered narrow page when the user explicitly asks for one.
- When something on a page genuinely needs a width limit (a lone form field, a
  reading-width paragraph), constrain THAT element, not the page container.
  Tables, lists, cards, and dashboards stay full width.

## shadcn-vue & Component Library

- ALWAYS use shadcn-vue components without modification if possible.
- ALWAYS install needed shadcn-vue components if they are not available in the current project, ONLY using the project's pinned command line installation tool: `pnpm exec shadcn-vue add [COMPONENT NAME]`
- ALWAYS run this post-add step right after `shadcn-vue add`. The live registry currently ships components that import `cn` from the unrelated npm package `cn` and adds that package as a dependency; the project's `cn` lives in `@/lib/utils`:
  ```bash
  for f in $(grep -rlE "from ['\"]cn['\"]" src/components/ui); do
    perl -pi -e 's{from (["\x27])cn\1}{from $1\@/lib/utils$1}' "$f"
  done
  if grep -q '"cn":' package.json; then pnpm remove cn; fi
  ```
- NEVER build components from scratch. If a default shadcn-vue component does not meet the project needs, create new components by composing shadcn-vue components.
- NEVER modify code in `/src/components/ui/`. These are library-installed components.

## CSS & Styling

- ALWAYS use TailwindCSS classes rather than manual CSS.
- NEVER hard code colors, use Tailwind's color system.

## Component Binding Patterns

- ALWAYS use `v-model` for two-way binding with shadcn-vue Switch and Checkbox components. These components use Reka UI internally which expects `modelValue`/`update:modelValue`, NOT `checked`/`update:checked`. Using `:checked` + `@update:checked` will not work.
