WI#{{ID}}
[{{owner}}] [WI#{{owner_number}}] - [role: owner]
{{#each people}}[{{username}}] [WI#{{number}}] - [role: {{role}}{{#if since}} | since: {{since}}{{/if}}]{{/each}}
{{YYYY-MM-DD HH:MM}} IST
[{{type}}]
{{#if prev}}[prev: WI#{{prev}}]{{/if}}{{#if prev && next}} | {{/if}}{{#if next}}[next: WI#{{next}}]{{/if}}
1.1.0

{{#if deferred_from}}[deferred-from: WI#{{deferred_from}}]{{/if}}
{{#if deferred_to}}[deferred-to: {{deferred_to}}]{{/if}}
{{#each references}}[{{name}}]({{url}}){{/each}}

{{title}}

> {{summary}}

<!--
  Identity header (v1.1.0):
  - Line 1: the project number WI#NNN (never #NNN in a v1.1.0 file)
  - Then one person line per person on the WI: [username] [WI#personal-number] - [key: value | ...]
  - Exactly one owner, first; each username once; then assignees, co-workers, reviewers
  - role: owner|assignee|co-worker|reviewer (required); since: YYYY-MM-DD (optional); other keys allowed
  - Solo: the owner's personal number repeats the project number
-->

## Workitems

<!--
  Structure rules:
  - Dotted numbering: work-item (N) > sub-workitem (N.N) > task (N.N.N)
  - Max 5-7 work-items per file
  - Max 3-5 tasks per work-item
  - Max 3 sub-items per task
  - Anchor ID format: <a id="wi-{dotted with dashes}"></a>
  - Tags: `kind: work-item|sub-workitem|task` | `priority: high|medium|low`
  - Optional tags: `dependent` (only if in dependency table) | `annexure` (only if links to annexure)
  - Indentation: &nbsp;&nbsp; before backtick metadata line
-->

<a id="wi-1"></a>
- [ ] 1 {{work-item description}}
  &nbsp;&nbsp;`kind: work-item` | `priority: {{priority}}`
<a id="wi-1-1"></a>
- [ ] 1.1 {{sub-workitem description}}
  &nbsp;&nbsp;`kind: sub-workitem` | `priority: {{priority}}` | `dependent`
<a id="wi-1-1-1"></a>
- [ ] 1.1.1 {{task description}}
  &nbsp;&nbsp;`kind: task` | `priority: {{priority}}` | `dependent` | `annexure`

## Dependency Table

<!--
  Rules:
  - Only items WITH dependencies appear
  - No dependencies = no row, no `dependent` tag on the item
  - No circular dependencies allowed
  - Links use anchor references: [N.N](#wi-n-n)
-->

| Work Item | Depends on Work Items |
| --- | --- |
| [1.1](#wi-1-1) | [1](#wi-1) |
| [1.1.1](#wi-1-1-1) | [1.1](#wi-1-1) |

{{#if task_description}}
## Annexure/Task Description

<!--
  Rules:
  - The user's task description, stored VERBATIM as given during `--new` (no rewording)
  - Every line is prefixed with "> " so markdown inside it (e.g. "## ") cannot break section parsing
  - WI-level annexure: does NOT need an `annexure` tag on any item
  - Always the first annexure; on a split, it lives on the parent/feature WI only
-->

{{task_description_quoted}}
{{/if}}

## Annexure/{{Name}}

<!--
  Rules:
  - Namespace pattern: Annexure/Technical Design, Annexure/Debate Log, etc.
  - Only create if content exists
  - Items referencing this annexure carry the `annexure` tag
-->

{{annexure content}}

## Completion Checks

<!--
  Plain checkboxes — validation gates before WI can be marked complete.
-->

- [ ] Lint check
- [ ] Build check
- [ ] Sanity check
- [ ] Architecture decisions recorded in the KB, or none made

## Logs

<!--
  Two-column table. Date & Time in IST. Summary is descriptive.
  Log work-item level events, not individual tasks.
  Log: creation, completion, deferral, new items added, scope changes.
-->

| Date & Time (IST) | Summary |
| --- | --- |
| {{YYYY-MM-DD HH:MM}} | WI created from planning session |

## Completion Note

<!--
  Final closure notes added when WI is marked complete.
  Summary of what was achieved, any deviations from plan, follow-up items.
-->

{{completion note}}
