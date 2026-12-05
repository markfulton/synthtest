# Persona files

A persona file is JSON with a `personas` array. Only `id` and `name` are required. Everything else makes the run more realistic and the analytics richer, so fill in what you know.

```json
{
  "schema": "synthtest/personas@1",
  "project": "my-product",
  "product": { "name": "My Product", "url": "https://my-product.com", "one_liner": "What it does in one sentence." },
  "personas": [ { "id": "sam-busy-owner", "name": "Sam Ortiz" } ]
}
```

## Fields the tools read

| Field | Used for |
| --- | --- |
| `id`, `name`, `color` | Identity in every layer, the panel and the report. |
| `segment` | Shown on the persona card. |
| `firmographics.role`, `company_type`, `team_size` | Persona card, and the context Jev gets. |
| `ai_maturity.level`, `tools_today`, `has_tried_agents` | Context for prediction. Rename the block if your product is not about AI: the agent reads the whole persona. |
| `reason_for_buying`, `job_to_be_done` | Why they came. Drives what the agent does. |
| `outcomes.primary`, `outcomes.secondary` | The two workflows to attempt: `label`, `first_prompt` (what they would type), `success_looks_like`. |
| `objections` | The questions they need answered before buying. |
| `behavior.viewport` | The screen size the agent sets. Use a phone size for mobile personas. |
| `behavior.reading_style`, `patience`, `tolerance_for_jargon`, `exploration_before_commit`, `typing`, `abandon_triggers` | How the agent moves, how fast it types, and when the persona gives up. Numbers are 0 to 1. |
| `acquisition.channel`, `entry_page` | Where the run starts and what the persona saw before arriving. |

## Fields for your own analytics

Add anything you want to slice results by later: `demographics`, `analytics.tags`, predicted conversion, lifetime value, churn risk, willingness to pay. They are kept in the project and exported with every session.

## Writing good personas

- Start from real customers: support tickets, sales calls, signup answers, usage data.
- Give each persona a different reason for buying and a different primary outcome. Five personas who want the same thing find the same problems.
- Include at least one who is not technical, one who is cautious about data, and one on a phone.
- Write `first_prompt` in the persona's own words, at the length they would really type.
- Mark the file `"synthetic": true` and use invented names and companies.
