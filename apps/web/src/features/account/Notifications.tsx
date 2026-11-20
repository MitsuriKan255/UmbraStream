import { Bell } from 'lucide-react';
import { Link } from 'react-router-dom';
import { Empty, Message, Skeleton } from '../../components/ui';
import { api, errorText, useResource } from '../../lib/api';
import { useState } from 'react';

type Alert = { id: string; title: string; href: string; at: number; unread: boolean };
const date = new Intl.DateTimeFormat('es', { dateStyle: 'medium', timeStyle: 'short' });

export function Notifications() {
  const { data, loading, error, refresh } = useResource<Alert[]>('/api/me/notifications', 30000);
  const [issue, setIssue] = useState('');
  async function markRead() {
    setIssue('');
    try { await api('/api/me/notifications/read', { method: 'PUT' }); refresh(); }
    catch (error) { setIssue(errorText(error)); }
  }
  return <section className="page-stack">
    <div className="section-heading"><h1>Avisos</h1>{data?.some(item => item.unread) &&
      <button className="button secondary" onClick={() => void markRead()}>Marcar como leídos</button>}</div>
    {(error || issue) && <Message retry={refresh}>{issue || error}</Message>}
    {loading ? <Skeleton /> : data?.length ? <div className="admin-list">{data.map(item => <Link key={item.id} to={item.href} className="admin-item">
      <Bell size={17} /><span className="admin-item-main"><strong>{item.title}</strong>
        <small>{item.at ? date.format(item.at) : 'Requiere atención'}{item.unread && ' · Nuevo'}</small></span>
    </Link>)}</div> : <Empty icon={Bell} title="Sin avisos">Sigue una serie para recibir avisos de nuevos episodios.</Empty>}
  </section>;
}
