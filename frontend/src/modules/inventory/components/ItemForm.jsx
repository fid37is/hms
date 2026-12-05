// src/modules/inventory/components/ItemForm.jsx
import { useState, useMemo } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import * as invApi from '../../../lib/api/inventoryApi';
import toast from 'react-hot-toast';

// Shared category list — import this into SupplierForm too
export const INVENTORY_CATEGORIES = [
  { value: 'linen',        label: 'Linen & Bedding'   },
  { value: 'toiletries',   label: 'Toiletries'        },
  { value: 'cleaning',     label: 'Cleaning Supplies' },
  { value: 'food_beverage',label: 'Food & Beverage'   },
  { value: 'maintenance',  label: 'Maintenance'       },
  { value: 'office',       label: 'Office Supplies'   },
  { value: 'electronics',  label: 'Electronics'       },
  { value: 'furniture',    label: 'Furniture'         },
  { value: 'other',        label: 'Other'             },
];

// Units for stock items: by weight/volume (kg, litres — decimals allowed) or by pack (bottles, crates, bags…)
const UNITS = ['pieces', 'kg', 'litres', 'bottles', 'cans', 'crates', 'cartons', 'packs', 'bags', 'trays', 'boxes', 'rolls', 'sets', 'units'];

// Starting points for the Sub-category field (it is free text — hotels can type their own).
export const SUGGESTED_SUBCATEGORIES = {
  food_beverage: ['Beverages', 'Soft Drinks', 'Alcohol', 'Dry Goods', 'Fresh Produce', 'Meat & Fish', 'Dairy', 'Spices & Condiments'],
  linen:         ['Bed Linen', 'Towels', 'Curtains', 'Uniforms'],
  toiletries:    ['Bath', 'Dental', 'Hair', 'Skin Care', 'Guest Amenities'],
  cleaning:      ['Detergents', 'Disinfectants', 'Equipment', 'Consumables'],
  maintenance:   ['Electrical', 'Plumbing', 'Tools', 'Paint', 'Spare Parts'],
  office:        ['Stationery', 'Printing', 'Computer Accessories'],
  electronics:   ['Appliances', 'Cables & Accessories'],
  furniture:     ['Beds', 'Seating', 'Tables', 'Fittings'],
};

export default function ItemForm({ item, onSuccess, onClose }) {
  const isEdit = !!item;

  const [form, setForm] = useState(() => ({
    name:          item?.name          ?? '',
    category:      item?.category      ?? '',
    subcategory:   item?.subcategory   ?? '',
    unit:          item?.unit          ?? 'pieces',
    current_stock: item?.current_stock != null ? String(item.current_stock) : '0',
    reorder_level: item?.reorder_level != null ? String(item.reorder_level) : '10',
    unit_cost:     item?.unit_cost     != null ? String(item.unit_cost / 100) : '',
    supplier_id:   item?.supplier_id   ?? '',
    notes:         item?.notes         ?? '',
  }));

  const { data: allSuppliers } = useQuery({
    queryKey: ['suppliers'],
    queryFn:  () => invApi.getSuppliers().then(r => r.data.data),
  });

  // Filter suppliers to match the selected category.
  // If no category is selected, show all suppliers.
  const filteredSuppliers = useMemo(() => {
    const list = allSuppliers || [];
    if (!form.category) return list;
    return list.filter(s => s.category === form.category);
  }, [allSuppliers, form.category]);

  // Sub-category suggestions: the usual ones for the category plus any already used by other items
  const { data: allItems } = useQuery({
    queryKey: ['inventory-items'],
    queryFn:  () => invApi.getItems({ limit: 1000 }).then(r => r.data.data),
  });
  const subcategoryOptions = useMemo(() => {
    const seen = new Map();
    const add  = (v) => { const t = (v || '').trim(); if (t && !seen.has(t.toLowerCase())) seen.set(t.toLowerCase(), t); };
    (allItems || []).filter(i => i.category === form.category).forEach(i => add(i.subcategory));
    (SUGGESTED_SUBCATEGORIES[form.category] || []).forEach(add);
    return [...seen.values()].sort((a, b) => a.localeCompare(b));
  }, [allItems, form.category]);

  const noSuppliersInCategory = form.category && filteredSuppliers.length === 0;

  const save = useMutation({
    mutationFn: (d) => isEdit ? invApi.updateItem(item.id, d) : invApi.createItem(d),
    onSuccess: () => { toast.success(isEdit ? 'Item updated' : 'Item created'); onSuccess(); },
    onError:   (e) => toast.error(e.response?.data?.message || 'Failed'),
  });

  const handleChange = e => {
    const { name, value } = e.target;
    setForm(prev => {
      const next = { ...prev, [name]: value };
      // A sub-category belongs to its category
      if (name === 'category' && value !== prev.category) next.subcategory = '';
      // Clear supplier if it no longer belongs to the newly selected category
      if (name === 'category' && prev.supplier_id) {
        const currentSupplier = (allSuppliers || []).find(s => s.id === prev.supplier_id);
        if (currentSupplier && currentSupplier.category !== value) {
          next.supplier_id = '';
        }
      }
      return next;
    });
  };

  const handleSubmit = e => {
    e.preventDefault();
    save.mutate({
      ...form,
      unit_cost:     form.unit_cost ? Math.round(Number(form.unit_cost) * 100) : 0,
      current_stock: Number(form.current_stock),
      reorder_level: Number(form.reorder_level),
      supplier_id:   form.supplier_id || null,
      subcategory:   form.subcategory.trim() || null,
    });
  };

  return (
    <form onSubmit={handleSubmit} className="space-y-4">
      <div className="grid grid-cols-2 gap-3">

        <div className="form-group">
          <label className="label" htmlFor="if-name">Name *</label>
          <input id="if-name" name="name" className="input" required
            value={form.name} onChange={handleChange} />
        </div>

        <div className="form-group">
          <label className="label" htmlFor="if-category">Category</label>
          <select id="if-category" name="category" className="input"
            value={form.category} onChange={handleChange}>
            <option value="">— None —</option>
            {INVENTORY_CATEGORIES.map(({ value, label }) => (
              <option key={value} value={value}>{label}</option>
            ))}
          </select>
        </div>

        <div className="form-group">
          <label className="label" htmlFor="if-subcategory">Sub-category</label>
          <input id="if-subcategory" name="subcategory" className="input" list="if-subcategory-list" maxLength={60}
            placeholder={form.category ? 'e.g. ' + (subcategoryOptions[0] || 'Soft Drinks') : 'Pick a category first'}
            disabled={!form.category} value={form.subcategory} onChange={handleChange} autoComplete="off" />
          <datalist id="if-subcategory-list">
            {subcategoryOptions.map(o => <option key={o} value={o} />)}
          </datalist>
        </div>

        <div className="form-group">
          <label className="label" htmlFor="if-unit">Unit *</label>
          <select id="if-unit" name="unit" className="input"
            value={form.unit} onChange={handleChange}>
            {[...new Set([...UNITS, form.unit])].map(u => (
              <option key={u} value={u}>{u}</option>
            ))}
          </select>
        </div>

        <div className="form-group">
          <label className="label" htmlFor="if-unit_cost">Unit Cost (₦)</label>
          <input id="if-unit_cost" name="unit_cost" type="number" min="0" step="0.01" className="input"
            value={form.unit_cost} onChange={handleChange} />
        </div>

        <div className="form-group">
          <label className="label" htmlFor="if-current_stock">Current Stock</label>
          <input id="if-current_stock" name="current_stock" type="number" min="0" step="any" className="input"
            value={form.current_stock} onChange={handleChange} />
        </div>

        <div className="form-group">
          <label className="label" htmlFor="if-reorder_level">Reorder Level</label>
          <input id="if-reorder_level" name="reorder_level" type="number" min="0" step="any" className="input"
            value={form.reorder_level} onChange={handleChange} />
        </div>

      </div>

      <div className="form-group">
        <label className="label" htmlFor="if-supplier_id">
          Supplier
          {form.category && !noSuppliersInCategory && (
            <span className="ml-1.5 text-xs font-normal" style={{ color: 'var(--text-muted)' }}>
              — filtered by category
            </span>
          )}
        </label>
        <select id="if-supplier_id" name="supplier_id" className="input"
          value={form.supplier_id} onChange={handleChange}
          >
          <option value="">None</option>
          {filteredSuppliers.map(s => (
            <option key={s.id} value={s.id}>{s.name}</option>
          ))}
        </select>
        {noSuppliersInCategory && (
          <p className="text-xs mt-1" style={{ color: 'var(--s-yellow-text)' }}>
            No suppliers registered under this category yet. You can still save without one.
          </p>
        )}
      </div>

      <div className="form-group">
        <label className="label" htmlFor="if-notes">Notes</label>
        <textarea id="if-notes" name="notes" rows={2} className="input"
          value={form.notes} onChange={handleChange} />
      </div>

      <div className="flex justify-end gap-2 pt-1">
        <button type="button" onClick={onClose} className="btn-secondary">Cancel</button>
        <button type="submit" disabled={save.isPending} className="btn-primary">
          {save.isPending ? 'Saving…' : isEdit ? 'Save Changes' : 'Create Item'}
        </button>
      </div>
    </form>
  );
}