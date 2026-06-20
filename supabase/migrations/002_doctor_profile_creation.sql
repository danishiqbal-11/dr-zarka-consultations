-- Authenticated doctors may create only their own profile.
-- Account creation itself remains closed and is handled in the Supabase dashboard.
create policy "Doctors create their own profile"
on public.doctor_profiles for insert
to authenticated
with check (auth.uid() = id);

