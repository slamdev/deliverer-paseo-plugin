export const LOAN_DAYS = 21;
export const MAX_LOANS = 5;

export function createLibrary({ copies, today = () => new Date() }) {
  const loans = [];

  const isOut = (copyId) => loans.some((loan) => loan.copyId === copyId && !loan.returnedAt);

  return {
    lend(titleId, memberId) {
      if (loans.filter((loan) => loan.memberId === memberId && !loan.returnedAt).length >= MAX_LOANS) {
        throw new Error("Member has too many loans");
      }
      const copy = copies.find((candidate) => candidate.titleId === titleId && !isOut(candidate.id));
      if (!copy) throw new Error("No copy available");
      const dueAt = new Date(today());
      dueAt.setDate(dueAt.getDate() + LOAN_DAYS);
      const loan = { copyId: copy.id, memberId, dueAt, returnedAt: null };
      loans.push(loan);
      return loan;
    },
    giveBack(copyId) {
      const loan = loans.find((candidate) => candidate.copyId === copyId && !candidate.returnedAt);
      if (!loan) throw new Error("Copy is not on loan");
      loan.returnedAt = today();
      return loan;
    },
    loansOf: (memberId) => loans.filter((loan) => loan.memberId === memberId && !loan.returnedAt),
  };
}
