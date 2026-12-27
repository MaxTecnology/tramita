// E-mails are stored in lower case; comparing without case covers older rows typed otherwise. Prisma turns
// that into ILIKE, where "_" and "%" match anything: escaped, "an_@x.com" does not find "ana@x.com".
export const sameEmail = (email: string) => ({
  equals: email.trim().replace(/[\\_%]/g, '\\$&'),
  mode: 'insensitive' as const,
})
