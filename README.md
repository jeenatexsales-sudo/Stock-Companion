# Stock Companion

Your Meesho inventory / daily-orders / restock / label-cropping tool — rebuilt as a standalone app with a custom "Claude" design (warm cream + terracotta, serif headings).

Backed by a fresh Supabase project (`stock companion`, ref `dfbfjdktzblcerpezvqg`) — not the old Lovable project, by design. It starts empty; there's no existing data to carry over.

## 1. Your Supabase project

`.env` is already filled in and pointed at this project:
```
VITE_SUPABASE_URL=https://dfbfjdktzblcerpezvqg.supabase.co
VITE_SUPABASE_ANON_KEY=<already set>
VITE_SKIP_AUTH=false
```

The full schema is provisioned and live: `products`, `product_sizes`, `catalogs`, `catalog_products`, `daily_orders`, `daily_order_items`, `restocks`, `restock_items`, `sku_usage`, `undo_log` — all with row-level security scoping every row to its owning user, plus the `apply_daily_order` / `apply_restock` / `revert_daily_order` / `revert_restock` RPC functions the app calls to deduct/restore stock atomically. A private `product-images` storage bucket is set up for product photos.

Since it's a real backend now, normal login is back on (`VITE_SKIP_AUTH=false`). **Create an account** from the sign-in screen (email + password) to get started — every table's `user_id` column is a foreign key to `auth.users`, so you do need a real signed-in user before anything can be saved.

If you want "Sign in with Google" too, enable the **Google** provider under **Authentication → Providers** in the Supabase dashboard for this project — that's a dashboard-only setting I can't flip for you.

## 2. Run it locally

```bash
npm install
npm run dev
```

Opens at `http://localhost:5173`.

## 3. Use it from your phone

This is a normal web app, so put it on the internet with any static host. Easiest options, both free:

**Vercel**
```bash
npm install -g vercel
vercel
```
Follow the prompts, then add `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY` as environment variables in the Vercel project settings and redeploy.

**Netlify**
```bash
npm install -g netlify-cli
npm run build
netlify deploy --prod --dir=dist
```
Same idea — set the two env vars in Netlify's site settings.

Once deployed, open the URL on your phone and (optionally) "Add to Home Screen" for an app-like icon.

## 4. Making changes later

This is a plain Vite + React + TypeScript project — no Lovable dependency. Open the folder in Claude Code (or hand it to me in a future Cowork session) and describe whatever you want changed; I can edit it directly.

Structure:
- `src/pages/` — one folder per screen (orders, restock, inventory, reports, labels, cutting)
- `src/components/` — shared pieces (forms, sheets, the PDF crop canvas, undo history)
- `src/components/ui/` — buttons/cards/inputs/etc., the design system
- `src/lib/` — Supabase client, database types, PDF parsing, size-sorting logic
- `src/index.css` — color palette and design tokens (change these to retheme the whole app)

## Notes

- "Cutting stock" page is a placeholder — tell me what it should do and I'll build it.
- Verified: `npm run build` compiles and bundles cleanly (TypeScript strict-checks pass, Vite production build succeeds).
