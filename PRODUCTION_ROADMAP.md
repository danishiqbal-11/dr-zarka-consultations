# Dr. Zarka consultation platform

## Production stages

1. **Foundation** — Vite project, environment configuration, Supabase schema and row-level security.
2. **Doctor authentication** — real sign-in, password recovery, protected dashboard and persisted profile.
3. **Scheduling** — database-backed slots, timezone handling, atomic reservations, cancellation and rescheduling.
4. **Payments** — Razorpay order creation, verified webhooks, payment status and refunds.
5. **Communication** — transactional email/SMS and Google Meet, Zoom or Teams meeting creation.
6. **Launch controls** — consent, privacy pages, audit logging, monitoring, backups and deployment.

## Security decisions

- Doctor registration is closed; new doctors are added by an administrator.
- Patients can book as guests, but appointment and medical details are never publicly readable.
- The browser receives only the Supabase anonymous key. Service keys and payment secrets stay server-side.
- Slot reservation is atomic and expires after 15 minutes to prevent double booking.
- Prices are stored in paise and are read from the doctor profile, never trusted from the browser.

## Stage 1 setup

1. Create a Supabase project.
2. Run `supabase/migrations/001_initial_schema.sql` in its SQL editor.
3. Copy `.env.example` to `.env.local` and add the project URL and anonymous key.
4. Install dependencies with `npm install` and start locally with `npm run dev`.

Do not place the Supabase service-role key, Razorpay secret, or email-provider secret in a `VITE_` environment variable.
