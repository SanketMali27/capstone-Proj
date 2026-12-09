import { useState } from 'react';
import { useAuth } from '../context/AuthContext';

export default function Profile() {
  const { user, updateProfile } = useAuth();
  const [form, setForm] = useState({
    name: user?.name || '',
    organizationName: user?.organizationName || '',
    email: user?.email || '',
    phone: user?.phone || '',
    address: user?.address || '',
    animalType: user?.animalType || '',
    industryType: user?.industryType || '',
    currentPassword: '',
    newPassword: ''
  });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');

  const updateField = (field, value) => {
    setForm((current) => ({ ...current, [field]: value }));
  };

  const handleSubmit = async (event) => {
    event.preventDefault();
    setSaving(true);
    setError('');
    setSuccess('');

    try {
      await updateProfile(form);
      setForm((current) => ({ ...current, currentPassword: '', newPassword: '' }));
      setSuccess('Your profile has been updated.');
    } catch (requestError) {
      setError(requestError.response?.data?.message || 'Unable to update your profile.');
    } finally {
      setSaving(false);
    }
  };

  const inputClass = 'w-full rounded-2xl border border-stone-200 bg-white px-4 py-3 text-sm outline-none focus:border-slate-500 focus:ring-2 focus:ring-slate-100';
  const labelClass = 'mb-2 block text-sm font-medium text-slate-700';

  return (
    <section className="mx-auto max-w-3xl rounded-[2rem] border border-stone-200 bg-white p-6 shadow-sm sm:p-8">
      <p className="text-sm uppercase tracking-[0.22em] text-slate-500">Account settings</p>
      <h1 className="mt-2 text-3xl font-semibold text-slate-900">Edit profile</h1>
      <p className="mt-2 text-sm text-slate-600">
        Update your contact details and address. FoodBridge finds your map location from the address you enter.
      </p>

      <form onSubmit={handleSubmit} className="mt-6 grid gap-5 sm:grid-cols-2">
        <div>
          <label className={labelClass} htmlFor="profile-name">Full name</label>
          <input id="profile-name" className={inputClass} value={form.name} onChange={(event) => updateField('name', event.target.value)} required />
        </div>
        <div>
          <label className={labelClass} htmlFor="profile-organization">Organisation name</label>
          <input id="profile-organization" className={inputClass} value={form.organizationName} onChange={(event) => updateField('organizationName', event.target.value)} />
        </div>
        <div>
          <label className={labelClass} htmlFor="profile-email">Email</label>
          <input id="profile-email" type="email" className={inputClass} value={form.email} onChange={(event) => updateField('email', event.target.value)} required />
        </div>
        <div>
          <label className={labelClass} htmlFor="profile-phone">Phone</label>
          <input id="profile-phone" type="tel" className={inputClass} value={form.phone} onChange={(event) => updateField('phone', event.target.value)} />
        </div>
        <div className="sm:col-span-2">
          <label className={labelClass} htmlFor="profile-address">Address</label>
          <textarea id="profile-address" className={inputClass} rows={3} value={form.address} onChange={(event) => updateField('address', event.target.value)} required />
          <p className="mt-1 text-xs text-slate-500">Include city, state/region, and country for a more accurate map location.</p>
        </div>

        {user?.role === 'animal_husbandry' && (
          <div className="sm:col-span-2">
            <label className={labelClass} htmlFor="profile-animal-type">Animal type</label>
            <input id="profile-animal-type" className={inputClass} value={form.animalType} onChange={(event) => updateField('animalType', event.target.value)} />
          </div>
        )}
        {user?.role === 'industry' && (
          <div className="sm:col-span-2">
            <label className={labelClass} htmlFor="profile-industry-type">Industry type</label>
            <input id="profile-industry-type" className={inputClass} value={form.industryType} onChange={(event) => updateField('industryType', event.target.value)} />
          </div>
        )}

        <div className="sm:col-span-2 border-t border-stone-100 pt-5">
          <h2 className="font-semibold text-slate-900">Change password</h2>
          <p className="mt-1 text-xs text-slate-500">Leave these fields blank to keep your current password.</p>
        </div>
        <div>
          <label className={labelClass} htmlFor="current-password">Current password</label>
          <input id="current-password" type="password" autoComplete="current-password" className={inputClass} value={form.currentPassword} onChange={(event) => updateField('currentPassword', event.target.value)} />
        </div>
        <div>
          <label className={labelClass} htmlFor="new-password">New password</label>
          <input id="new-password" type="password" autoComplete="new-password" minLength={8} className={inputClass} value={form.newPassword} onChange={(event) => updateField('newPassword', event.target.value)} />
        </div>

        {error && <p className="sm:col-span-2 rounded-2xl bg-rose-50 px-4 py-3 text-sm text-rose-700">{error}</p>}
        {success && <p className="sm:col-span-2 rounded-2xl bg-emerald-50 px-4 py-3 text-sm text-emerald-700">{success}</p>}

        <div className="sm:col-span-2 flex justify-end">
          <button type="submit" disabled={saving} className="rounded-2xl bg-slate-900 px-6 py-3 text-sm font-semibold text-white transition hover:bg-slate-800 disabled:opacity-60">
            {saving ? 'Saving profile...' : 'Save changes'}
          </button>
        </div>
      </form>
    </section>
  );
}
