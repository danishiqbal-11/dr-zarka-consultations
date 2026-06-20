-- Dr. Zarka consultation platform: initial production schema.
-- Apply through the Supabase SQL editor or `supabase db push`.

create extension if not exists pgcrypto;

create type public.slot_status as enum ('available', 'reserved', 'booked', 'blocked');
create type public.appointment_status as enum (
  'pending_payment', 'confirmed', 'cancelled', 'completed', 'no_show', 'refunded'
);
create type public.meeting_provider as enum ('zoom', 'google_meet', 'microsoft_teams');

create table public.doctor_profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  display_name text not null default 'Dr. Zarka' check (char_length(display_name) between 2 and 100),
  slug text not null unique check (slug ~ '^[a-z0-9]+(?:-[a-z0-9]+)*$'),
  specialty text not null,
  qualifications text not null,
  experience_years smallint not null check (experience_years between 0 and 80),
  registration_number text,
  bio text not null check (char_length(bio) between 20 and 2000),
  consultation_fee_paise integer not null check (consultation_fee_paise >= 0),
  consultation_duration_minutes smallint not null default 30 check (consultation_duration_minutes between 10 and 180),
  timezone text not null default 'Asia/Kolkata',
  meeting_provider public.meeting_provider not null default 'google_meet',
  is_public boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.availability_slots (
  id uuid primary key default gen_random_uuid(),
  doctor_id uuid not null references public.doctor_profiles(id) on delete cascade,
  starts_at timestamptz not null,
  ends_at timestamptz not null,
  status public.slot_status not null default 'available',
  reservation_expires_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint valid_slot_period check (ends_at > starts_at),
  constraint reasonable_slot_length check (ends_at <= starts_at + interval '3 hours'),
  unique (doctor_id, starts_at)
);

create index availability_slots_public_lookup
  on public.availability_slots (doctor_id, starts_at)
  where status = 'available';

create table public.appointments (
  id uuid primary key default gen_random_uuid(),
  public_reference text not null unique default upper(substr(encode(gen_random_bytes(6), 'hex'), 1, 10)),
  slot_id uuid not null unique references public.availability_slots(id),
  doctor_id uuid not null references public.doctor_profiles(id),
  patient_name text not null check (char_length(patient_name) between 2 and 120),
  patient_email text not null,
  patient_phone text not null,
  consultation_reason text not null check (char_length(consultation_reason) between 5 and 2000),
  status public.appointment_status not null default 'pending_payment',
  amount_paise integer not null check (amount_paise >= 0),
  currency char(3) not null default 'INR',
  payment_provider text,
  payment_order_id text unique,
  payment_id text unique,
  meeting_url text,
  cancellation_reason text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index appointments_doctor_schedule on public.appointments (doctor_id, created_at desc);
create index appointments_patient_email on public.appointments (lower(patient_email));

-- Keep updated_at reliable without trusting browser input.
create or replace function public.set_updated_at()
returns trigger language plpgsql set search_path = '' as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

create trigger doctor_profiles_updated_at before update on public.doctor_profiles
for each row execute function public.set_updated_at();
create trigger availability_slots_updated_at before update on public.availability_slots
for each row execute function public.set_updated_at();
create trigger appointments_updated_at before update on public.appointments
for each row execute function public.set_updated_at();

alter table public.doctor_profiles enable row level security;
alter table public.availability_slots enable row level security;
alter table public.appointments enable row level security;

-- Patients may only read profiles explicitly published by the doctor.
create policy "Public profiles are readable"
on public.doctor_profiles for select
using (is_public = true or auth.uid() = id);

create policy "Doctors update their own profile"
on public.doctor_profiles for update
to authenticated using (auth.uid() = id) with check (auth.uid() = id);

-- Public visitors can see only bookable future slots, never blocked/reserved details.
create policy "Public available slots are readable"
on public.availability_slots for select
using (
  (status = 'available' and starts_at > now())
  or auth.uid() = doctor_id
);

create policy "Doctors create their own slots"
on public.availability_slots for insert
to authenticated with check (auth.uid() = doctor_id);
create policy "Doctors update their own slots"
on public.availability_slots for update
to authenticated using (auth.uid() = doctor_id) with check (auth.uid() = doctor_id);
create policy "Doctors delete their own slots"
on public.availability_slots for delete
to authenticated using (auth.uid() = doctor_id);

-- Appointment rows contain medical/contact data: only the assigned doctor can read them.
create policy "Doctors read their appointments"
on public.appointments for select
to authenticated using (auth.uid() = doctor_id);
create policy "Doctors update their appointments"
on public.appointments for update
to authenticated using (auth.uid() = doctor_id) with check (auth.uid() = doctor_id);

-- Atomic booking entry point. It locks the slot before storing patient information.
-- Payment order creation will move to a server-side Edge Function in the payment stage.
create or replace function public.reserve_appointment(
  p_slot_id uuid,
  p_patient_name text,
  p_patient_email text,
  p_patient_phone text,
  p_consultation_reason text
)
returns table (appointment_id uuid, public_reference text, amount_paise integer)
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_slot public.availability_slots%rowtype;
  v_profile public.doctor_profiles%rowtype;
  v_appointment public.appointments%rowtype;
begin
  if length(trim(p_patient_name)) < 2
    or position('@' in p_patient_email) < 2
    or length(trim(p_patient_phone)) < 7
    or length(trim(p_consultation_reason)) < 5 then
    raise exception 'Invalid booking details';
  end if;

  select * into v_slot from public.availability_slots
  where id = p_slot_id and status = 'available' and starts_at > now()
  for update;

  if not found then raise exception 'This slot is no longer available'; end if;

  select * into v_profile from public.doctor_profiles
  where id = v_slot.doctor_id and is_public = true;
  if not found then raise exception 'Doctor is not accepting bookings'; end if;

  update public.availability_slots set
    status = 'reserved', reservation_expires_at = now() + interval '15 minutes'
  where id = v_slot.id;

  insert into public.appointments (
    slot_id, doctor_id, patient_name, patient_email, patient_phone,
    consultation_reason, amount_paise
  ) values (
    v_slot.id, v_slot.doctor_id, trim(p_patient_name), lower(trim(p_patient_email)),
    trim(p_patient_phone), trim(p_consultation_reason), v_profile.consultation_fee_paise
  ) returning * into v_appointment;

  return query select v_appointment.id, v_appointment.public_reference, v_appointment.amount_paise;
end;
$$;

revoke all on function public.reserve_appointment(uuid,text,text,text,text) from public;
grant execute on function public.reserve_appointment(uuid,text,text,text,text) to anon, authenticated;

comment on table public.appointments is 'Sensitive patient booking data; never expose directly to anonymous clients.';
comment on function public.reserve_appointment is 'Atomically reserves one available future slot for 15 minutes.';

