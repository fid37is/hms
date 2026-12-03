// The status badge on a room is the control that changes its status. This builds that menu.
//
// Rule: once a room is dirty, only Housekeeping can make it available & clean (complete + inspect its
// cleaning task). So there is no "mark clean" here — a dirty room shows a hint instead, and a room that
// comes back from maintenance / out of order goes back as dirty so it gets cleaned first.

import { Brush, Ban, Sparkles, Unlock, CheckCircle2 } from 'lucide-react';

export function roomStatusItems(room, { request, onUnblock }) {
  const blocked = !!room.is_blocked;
  const s = room.status;
  const down = s === 'maintenance' || s === 'out_of_order';

  return [
    { label: 'Unblock room', icon: Unlock, hidden: !blocked || !onUnblock, onClick: onUnblock },
    { label: 'Mark dirty', icon: Brush, hidden: blocked || s === 'dirty' || down, onClick: () => request('dirty') },
    { label: 'Only housekeeping can mark it clean', icon: Sparkles, disabled: true, hidden: blocked || s !== 'dirty' },
    { label: 'Back in service (needs cleaning)', icon: CheckCircle2, hidden: blocked || !down, onClick: () => request('dirty') },
    { label: 'Mark out of order', icon: Ban, divider: true, hidden: blocked || s === 'out_of_order', onClick: () => request('out_of_order') },
  ];
}
