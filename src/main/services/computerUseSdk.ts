/**
 * Runtime values of the computer-use SDK (~0.5 MB). Import this module dynamically so the SDK loads
 * with the first computer-use call rather than at boot; re-exporting through a static import keeps
 * one SDK instance across lazy importers, so `instanceof ComputerUseError` holds between them.
 */
export { ComputerUse, ComputerUseError } from '@cherrystudio/computer-use'
