import { ExitType } from '../constants/final-settlement.constants';
import { SettlementDocumentData } from '../final-settlement.types';
import { detailRow, escapeHtml, settlementLetterPage } from './settlement-letter.layout';

/** Relieving and experience letter, given once the settlement is closed. */
export const getRelievingLetterTemplate = (data: SettlementDocumentData): string => {
  const isResignation = data.exitType === ExitType.RESIGNATION;
  return settlementLetterPage(
    isResignation ? 'Relieving and Experience Letter' : 'Relieving Letter',
    data,
    `
    <p class="salutation">To Whom It May Concern,</p>
    <p>
      This is to certify that <strong>${escapeHtml(data.employeeName)}</strong>${
      data.employeeCode ? ` (Employee Code ${escapeHtml(data.employeeCode)})` : ''
    } worked with <strong>${escapeHtml(data.companyName)}</strong>${
      data.designation ? ` as <strong>${escapeHtml(data.designation)}</strong>` : ''
    }${data.dateOfJoining ? ` from <strong>${data.dateOfJoining}</strong>` : ''} to
      <strong>${data.lastWorkingDate}</strong>.
    </p>

    <div class="key-details">
      ${detailRow('Name', data.employeeName, true)}
      ${detailRow('Employee Code', data.employeeCode)}
      ${detailRow('Designation', data.designation)}
      ${detailRow('Date of Joining', data.dateOfJoining)}
      ${detailRow('Last Working Day', data.lastWorkingDate, true)}
    </div>

    <p>
      ${
        isResignation
          ? `${escapeHtml(
              data.employeeFirstName,
            )} resigned, and is relieved of all duties from the close of work on the last working day.`
          : `${escapeHtml(
              data.employeeFirstName,
            )} is relieved of all duties from the close of work on the last working day.`
      }
      The full and final settlement is complete, and nothing is due between the company and
      ${escapeHtml(data.employeeFirstName)}.
    </p>
    ${
      isResignation
        ? `<p>During this time we found ${escapeHtml(
            data.employeeFirstName,
          )} sincere and hard working. We wish ${escapeHtml(
            data.employeeFirstName,
          )} every success in the future.</p>`
        : ''
    }
  `,
  );
};
