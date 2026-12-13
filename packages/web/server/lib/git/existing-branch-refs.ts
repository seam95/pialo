export interface BranchRefCheck {
  success: boolean;
  exitCode: number | null;
  message?: string;
}

export type BranchRefProbe = (branchName: string) => Promise<BranchRefCheck>;

const invalidBranchName = () => Object.assign(new Error('Invalid branch name'), { statusCode: 400 });

export const assertValidBranchName = async (branchName: string, check: BranchRefProbe): Promise<void> => {
  if (!branchName || branchName.startsWith('-') || branchName.includes('\0')) throw invalidBranchName();
  const result = await check(branchName);
  if (result.success) return;
  if (result.exitCode === 1) throw invalidBranchName();
  throw new Error(result.message || 'Failed to verify branch name');
};
