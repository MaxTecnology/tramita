// Saved as WhatsApp takes it (5582999991234); shown as people write it. Anything else is shown as it is
export const formatPhone = (phone: string) => phone.replace(/^55(\d{2})(\d{4,5})(\d{4})$/, '($1) $2-$3')
