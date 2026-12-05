import { useState } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, Plus, Pencil, Trash2, UserMinus, Search } from 'lucide-react';
import * as staffApi from '../../lib/api/staffApi';
import DataTable      from '../../components/shared/DataTable';
import StatusBadge    from '../../components/shared/StatusBadge';
import SlidePanel     from '../../components/shared/SlidePanel';
import ConfirmDialog  from '../../components/shared/ConfirmDialog';
import LoadingSpinner from '../../components/shared/LoadingSpinner';
import toast from 'react-hot-toast';

// One department: who is in it, their roles, and adding / removing / moving people.
export default function DepartmentPage() {
  const { id }   = useParams();
  const navigate = useNavigate();
  const qc       = useQueryClient();

  const [showAdd,      setShowAdd]      = useState(false);
  const [addSearch,    setAddSearch]    = useState('');
  const [showRename,   setShowRename]   = useState(false);
  const [name,         setName]         = useState('');
  const [removeTarget, setRemoveTarget] = useState(null);
  const [showDelete,   setShowDelete]   = useState(false);

  const { data: departments = [], isLoading: deptLoading } = useQuery({
    queryKey: ['departments'],
    queryFn:  () => staffApi.getDepartments().then(r => r.data.data),
  });
  const dept   = departments.find(d => d.id === id);
  const others = departments.filter(d => d.id !== id);

  const { data: members = [], isLoading: membersLoading } = useQuery({
    queryKey: ['staff', 'department', id],
    queryFn:  () => staffApi.getStaff({ department_id: id, limit: 200 }).then(r => r.data.data),
  });

  // everyone, so people from other departments (or none) can be brought in
  const { data: everyone = [] } = useQuery({
    queryKey: ['staff', 'all-for-assign'],
    queryFn:  () => staffApi.getStaff({ limit: 500 }).then(r => r.data.data),
    enabled:  showAdd,
  });

  const refresh = () => {
    qc.invalidateQueries({ queryKey: ['departments'] });
    qc.invalidateQueries({ queryKey: ['staff'] });
  };
  const fail = (e) => toast.error(e.response?.data?.message || 'Something went wrong');

  const assign = useMutation({
    mutationFn: ({ staffId, departmentId }) => staffApi.updateStaff(staffId, { department_id: departmentId }),
    onSuccess: (_, v) => { toast.success(v.message); refresh(); },
    onError: fail,
  });

  const rename = useMutation({
    mutationFn: (n) => staffApi.updateDepartment(id, { name: n }),
    onSuccess: () => { toast.success('Department renamed'); setShowRename(false); refresh(); },
    onError: fail,
  });

  const del = useMutation({
    mutationFn: () => staffApi.deleteDepartment(id),
    onSuccess: () => { toast.success('Department deleted'); refresh(); navigate('/staff?tab=departments'); },
    onError: (e) => { fail(e); setShowDelete(false); },
  });

  if (deptLoading) return <LoadingSpinner center />;
  if (!dept) return (
    <div className="space-y-3">
      <button onClick={() => navigate('/staff?tab=departments')} className="btn-ghost gap-1.5" style={{ color: 'var(--text-muted)' }}>
        <ArrowLeft size={14} /> Departments
      </button>
      <p style={{ color: 'var(--text-muted)' }}>Department not found</p>
    </div>
  );

  const moveTo = (member, departmentId) => {
    const target = others.find(d => d.id === departmentId);
    assign.mutate({ staffId: member.id, departmentId, message: `${member.full_name} moved to ${target?.name}` });
  };

  const candidates = everyone
    .filter(s => s.department_id !== id)
    .filter(s => !addSearch.trim() || s.full_name?.toLowerCase().includes(addSearch.trim().toLowerCase()));

  const columns = [
    { key: 'full_name', label: 'Name',
      render: r => (
        <div className="flex items-center gap-3">
          <div className="w-8 h-8 rounded-full flex items-center justify-center text-xs font-bold uppercase flex-shrink-0"
            style={{ backgroundColor: 'var(--brand-subtle)', color: 'var(--brand)' }}>
            {r.full_name?.charAt(0)}
          </div>
          <div>
            <p className="text-sm font-medium" style={{ color: 'var(--text-base)' }}>{r.full_name}</p>
            <p className="text-xs" style={{ color: 'var(--text-muted)' }}>{r.phone || '—'}</p>
          </div>
        </div>
      ),
    },
    { key: 'job_title', label: 'Role', render: r => r.job_title || <span style={{ color: 'var(--text-muted)' }}>No role set</span> },
    { key: 'status',    label: 'Status', render: r => <StatusBadge status={r.status || 'active'} /> },
    { key: 'actions', label: '', width: '280px',
      render: r => (
        <div className="flex gap-2 justify-end items-center" onClick={e => e.stopPropagation()}>
          {others.length > 0 && (
            <select className="input text-xs py-1" style={{ width: 'auto' }} value=""
              disabled={assign.isPending}
              onChange={e => e.target.value && moveTo(r, e.target.value)}>
              <option value="">Move to…</option>
              {others.map(d => <option key={d.id} value={d.id}>{d.name}</option>)}
            </select>
          )}
          <button onClick={() => setRemoveTarget(r)} className="text-xs px-2 py-1.5 rounded-md inline-flex items-center gap-1"
            style={{ backgroundColor: 'var(--s-red-bg)', color: 'var(--s-red-text)' }}>
            <UserMinus size={12} /> Remove
          </button>
        </div>
      ),
    },
  ];

  return (
    <div className="space-y-5">
      <div className="flex items-center gap-3 flex-wrap">
        <button onClick={() => navigate('/staff?tab=departments')} className="btn-ghost gap-1.5" style={{ color: 'var(--text-muted)' }}>
          <ArrowLeft size={14} />
        </button>
        <div className="flex-1 min-w-0">
          <h1 className="page-title">{dept.name}</h1>
          <p className="text-xs mt-0.5" style={{ color: 'var(--text-muted)' }}>
            {membersLoading ? 'Loading…' : `${members.length} staff member${members.length !== 1 ? 's' : ''}`}
          </p>
        </div>
        <div className="flex gap-2">
          <button onClick={() => { setAddSearch(''); setShowAdd(true); }} className="btn-primary text-xs">
            <Plus size={14} /> Add Staff
          </button>
          <button onClick={() => { setName(dept.name); setShowRename(true); }} className="btn-secondary text-xs">
            <Pencil size={13} /> Edit
          </button>
          <button onClick={() => setShowDelete(true)} className="text-xs px-3 py-1.5 rounded-md inline-flex items-center gap-1.5"
            style={{ backgroundColor: 'var(--s-red-bg)', color: 'var(--s-red-text)' }}>
            <Trash2 size={13} /> Delete
          </button>
        </div>
      </div>

      <DataTable columns={columns} data={members} loading={membersLoading}
        emptyTitle="No staff in this department yet" />

      {/* Add / bring in staff */}
      <SlidePanel open={showAdd} onClose={() => setShowAdd(false)} title={`Add Staff to ${dept.name}`}>
        <div className="space-y-3">
          <div className="relative">
            <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2" style={{ color: 'var(--text-muted)' }} />
            <input className="input pl-8 text-sm" placeholder="Search staff…" value={addSearch}
              onChange={e => setAddSearch(e.target.value)} />
          </div>
          {candidates.length === 0 ? (
            <p className="text-sm text-center py-8" style={{ color: 'var(--text-muted)' }}>
              {everyone.length ? 'No one else to add.' : 'Loading…'}
            </p>
          ) : (
            <div className="rounded-xl overflow-hidden" style={{ border: '1px solid var(--border-soft)' }}>
              {candidates.map((s, i) => (
                <div key={s.id} className="flex items-center gap-3 px-3 py-3"
                  style={{ borderTop: i ? '1px solid var(--border-soft)' : 'none' }}>
                  <div className="flex-1 min-w-0">
                    <p className="text-sm font-medium truncate" style={{ color: 'var(--text-base)' }}>{s.full_name}</p>
                    <p className="text-xs truncate" style={{ color: 'var(--text-muted)' }}>
                      {s.job_title || 'No role set'} · {s.departments?.name || 'No department'}
                    </p>
                  </div>
                  <button disabled={assign.isPending} className="btn-secondary text-xs px-3 py-1.5 whitespace-nowrap"
                    onClick={() => assign.mutate({
                      staffId: s.id, departmentId: id,
                      message: s.departments?.name ? `${s.full_name} moved from ${s.departments.name}` : `${s.full_name} added`,
                    })}>
                    {s.departments?.name ? 'Move here' : 'Add'}
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      </SlidePanel>

      {/* Rename */}
      <SlidePanel open={showRename} onClose={() => setShowRename(false)} title="Edit Department">
        <form onSubmit={e => { e.preventDefault(); if (name.trim()) rename.mutate(name.trim()); }} className="space-y-4">
          <div className="form-group">
            <label className="label" htmlFor="dept-rename">Department Name *</label>
            <input id="dept-rename" className="input" required autoFocus maxLength={60}
              value={name} onChange={e => setName(e.target.value)} />
          </div>
          <div className="flex justify-end pt-1">
            <button type="submit" disabled={rename.isPending || !name.trim()} className="btn-primary">
              {rename.isPending ? 'Saving…' : 'Save Changes'}
            </button>
          </div>
        </form>
      </SlidePanel>

      <ConfirmDialog
        open={!!removeTarget} onClose={() => setRemoveTarget(null)}
        onConfirm={() => {
          assign.mutate({ staffId: removeTarget.id, departmentId: null, message: `${removeTarget.full_name} removed from ${dept.name}` });
          setRemoveTarget(null);
        }}
        title="Remove from Department"
        message={`Remove ${removeTarget?.full_name} from ${dept.name}? They stay on the staff list with no department.`}
        confirmLabel="Remove" danger />

      <ConfirmDialog
        open={showDelete} onClose={() => setShowDelete(false)}
        onConfirm={() => del.mutate()}
        title="Delete Department"
        message={members.length > 0
          ? `${dept.name} still has ${members.length} staff. Move or remove them first, then delete it.`
          : `Delete the ${dept.name} department?`}
        confirmLabel="Delete" danger />
    </div>
  );
}