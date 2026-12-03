// Wording for booking groups, shared by the reservation panel, billing page and guest pages.
//   host        – one person pays for the group's stays (one account, one invoice)
//   introducer  – guests were brought in by someone but are on the system under their own names and pay their own bills

export const groupTitle = (kind, payer) => {
  const name = payer?.full_name;
  if (kind === 'introducer') return name ? `Introduced by ${name}` : 'Introduced guests';
  return name ? `Hosted by ${name}` : 'Group booking';
};

export const groupExplainer = (kind, payer) => {
  const name = payer?.full_name || 'the host';
  return kind === 'introducer'
    ? `Each guest pays their own bill. A stay can be moved onto ${name}'s account if ${name} agrees to pay for it.`
    : `Stays on ${name}'s account share one bill and one invoice. A stay can be set to pay its own bill instead.`;
};
