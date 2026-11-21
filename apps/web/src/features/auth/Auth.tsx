import { ArrowRight, Eye, EyeOff, ShieldCheck } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import type { User } from '../../../../../packages/shared';
import { Brand, Message } from '../../components/ui';
import { api, errorText } from '../../lib/api';

export function Auth({ setup, tokenRequired, onLogin }: { setup: boolean; tokenRequired: boolean; onLogin: (user: User) => void }) {
  const [show, setShow] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    setBusy(true);
    setError('');
    try {
      const user = await api<User>(setup ? '/api/setup' : '/api/auth/login', { method: 'POST', body: {
        username: form.get('username'), password: form.get('password'),
        ...(setup ? { name: form.get('name'), ...(tokenRequired ? { token: form.get('token') } : {}) } : {})
      } });
      onLogin(user);
    } catch (error) { setError(errorText(error)); }
    finally { setBusy(false); }
  }
  return <main className="auth-layout">
    <section className="auth-visual" aria-label="UmbraStream">
      <Brand />
      <div className="auth-orbit" aria-hidden="true"><span /><span /><span /><div className="nova-core" /></div>
      <div className="auth-visual-text"><h2>Tu colección,<br />en una sola pantalla.</h2><p>Películas, series, música y fotos de tu servidor personal.</p></div>
    </section>
    <section className="auth-content">
      <div className="auth-card">
        <div className="auth-mobile-brand"><Brand /></div>
        <span className="auth-symbol"><ShieldCheck size={23} strokeWidth={1.7} /></span>
        <h1>{setup ? 'Configura UmbraStream' : 'Inicia sesión'}</h1>
        <p>{setup ? 'Crea la cuenta de administrador de tu servidor.' : 'Accede a tu biblioteca personal.'}</p>
        <form onSubmit={submit} className="form-stack">
          {setup && <label>Nombre<input name="name" required maxLength={80} autoComplete="name" placeholder="Tu nombre" /></label>}
          <label>Usuario<input name="username" required minLength={3} maxLength={40} autoComplete="username" placeholder="Tu usuario" autoCapitalize="none" /></label>
          <label>Contraseña<span className="password-field">
            <input name="password" type={show ? 'text' : 'password'} required minLength={setup ? 10 : undefined} maxLength={72}
              autoComplete={setup ? 'new-password' : 'current-password'} placeholder={setup ? 'Al menos 10 caracteres' : 'Tu contraseña'} />
            <button type="button" className="icon-button" aria-label={show ? 'Ocultar contraseña' : 'Mostrar contraseña'} onClick={() => setShow(!show)}>{show ? <EyeOff size={17} /> : <Eye size={17} />}</button>
          </span></label>
          {setup && tokenRequired && <label>Código de instalación<input name="token" type="password" required maxLength={300} /></label>}
          {error && <Message>{error}</Message>}
          <button className="button primary auth-submit" disabled={busy}>{busy ? 'Guardando…' : setup ? 'Crear administrador' : 'Entrar'} <ArrowRight size={18} /></button>
        </form>
      </div>
    </section>
  </main>;
}
