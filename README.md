# Yalla Masri (يلا مصري) — Egyptian Arabic Learning Website

An interactive Egyptian Arabic learning website designed for **Ammar-only content publishing via Notion** and **free static hosting on Vercel**.

## How It Works
- **Public Visitors (Vercel)**: Read-only learning experience (`public/`). Visitors can browse lessons, take quizzes, and listen to recordings — with zero upload/delete controls.
- **Ammar Only (Local Studio + Notion Sync)**: You write lessons & add audio blocks in regular Notion pages, then sync them locally and push to GitHub so Vercel auto-deploys.

## Setup Notion Sync (One-Time)
1. Go to [Notion My Integrations](https://www.notion.so/my-integrations) and create a new Internal Integration. Copy the **Internal Integration Secret** (`NOTION_TOKEN`).
2. Create a parent page in Notion (e.g., `Yalla Masri`) and put your regular lesson pages inside it (each with text + Audio blocks).
3. In that parent Notion page, click `...` → **Connections** → connect your integration.
4. Copy the page ID from the Notion page URL (the 32-character hex string at the end).
5. Copy `.env.example` to `.env` and fill in `NOTION_TOKEN` and `NOTION_ROOT_PAGE_ID`.

## Daily Workflow
1. Start your local studio:
   ```powershell
   npm start
   ```
2. Open `http://localhost:3000/admin` and click **Sync from Notion Now** (or run `npm run sync:notion`).
3. Preview your site at `http://localhost:3000`.
4. Push to GitHub — Vercel automatically deploys `public/`!
