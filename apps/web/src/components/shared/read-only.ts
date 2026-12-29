import { createContext, useContext } from 'react'

// On in the portal of a company the office deactivated: what is inside shows the history and offers
// nothing that changes it (the API refuses it anyway). Off everywhere else, the office included.
const ReadOnlyContext = createContext(false)
export const ReadOnly = ReadOnlyContext.Provider
export const useReadOnly = () => useContext(ReadOnlyContext)
