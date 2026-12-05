import { useState, useEffect } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from 'react-router-dom';
import { ChevronRight } from 'lucide-react';
import * as staffApi from '../../../lib/api/staffApi';
import DataTable  from '../../../components/shared/DataTable';
import SlidePanel from '../../../components/shared/SlidePanel';
import toast from 'react-hot-toast';

// The department list. Click a department to open its own page (staff, roles, move / remove / add).
// "Add Department" lives in the Staff page header, like "Add Staff" and "Request Leave".
export default function Departments({ openForm, onFormClose }) {
  const qc       = useQueryClient();
  const navigate = useNavigate();
  const [showForm, setShowForm] = useState(false);
  const [name, setName]         = useState('');

  useEffect(() => { if (openForm) { setName(''); setShowForm(true); } }, [openForm]);
  const closeForm = () => { setShowForm(false); onFormClose?.(); };

  const { data: departments = [], isLoading } = useQuery({
    queryKey: ['departments'],
    queryFn:  () => staffApi.getDepartments().then(r => r.data.data),
  });

  const create = useMutation({
    mutationFn: (n) => staffApi.createDepartment({ name: n }),
    onSuccess: () => { toast.success('Department added'); closeForm(); qc.invalidateQueries({ queryKey: ['departments'] }); },
    onError:   (e) => toast.error(e.response?.data?.message || 'Something went wrong'),
  });

  const columns = [
    { key: 'name', label: 'Department',
      render: r => <span className="text-sm font-medium" style={{ color: 'var(--text-base)' }}>{r.name}</span> },
    { key: 'staff_count', label: 'Staff',
      render: r => <span className="text-sm">{r.staff_count ?? 0}</span> },
    { key: 'actions', label: '', width: '40px',
      render: () => <ChevronRight size={16} style={{ color: 'var(--text-muted)' }} /> },
  ];

  return (
    <>
      <DataTable columns={columns} data={departments} loading={isLoading}
        emptyTitle="No departments yet"
        onRowClick={r => navigate(`/staff/departments/${r.id}`)} />

      <SlidePanel open={showForm} onClose={closeForm} title="Add Department">
        <form onSubmit={e => { e.preventDefault(); if (name.trim()) create.mutate(name.trim()); }} className="space-y-4">
          <div className="form-group">
            <label className="label" htmlFor="dept-name">Department Name *</label>
            <input id="dept-name" className="input" required autoFocus maxLength={60}
              placeholder="e.g. Front Desk" value={name} onChange={e => setName(e.target.value)} />
          </div>
          <div className="flex justify-end pt-1">
            <button type="submit" disabled={create.isPending || !name.trim()} className="btn-primary">
              {create.isPending ? 'Saving…' : 'Add Department'}
            </button>
          </div>
        </form>
      </SlidePanel>
    </>
  );
}