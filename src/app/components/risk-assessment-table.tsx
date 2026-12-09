import React, { useRef } from "react";
import jsPDF from "jspdf";
import autoTable from "jspdf-autotable";
import { PageLayout } from "../components/page-layout";
import {
  BeforeControlsData,
  AfterControlsData,
  DetailsData,
} from "./new-risk-assessment";
import {
  calculateRiskScore,
  calculateRiskRating,
} from "../utils/risk-utils";
import {
  RISK_RATING_LEGEND,
  riskRatingColor,
  riskRatingPdf,
} from "../utils/risk-colors";

interface RiskAssessmentTableProps {
  beforeControls: BeforeControlsData;
  afterControls: AfterControlsData | null;
  details: DetailsData;
  onBack: () => void;
  onGenerate: (pdfBlob: Blob) => void;
}

export const RiskAssessmentTable: React.FC<
  RiskAssessmentTableProps
> = ({
  beforeControls,
  afterControls,
  details,
  onBack,
  onGenerate,
}) => {
  const reportRef = useRef<HTMLDivElement>(null);

const buildPDF = () => {
  const pdf = new jsPDF("l", "mm", "a4");

  const hazards = beforeControls?.hazards ?? [];
  const pageWidth = pdf.internal.pageSize.getWidth();
  const pageHeight = pdf.internal.pageSize.getHeight();

  // ================= HEADER =================

  const sideMargin = 14;
  const logoMaxW = 45;
  const logoMaxH = 24;

  // Logo: scaled to FIT the box while keeping its own proportions,
  // right-aligned to the page margin (never stretched or squashed).
  if (details.companyLogo) {
    try {
      const props = pdf.getImageProperties(details.companyLogo);
      const ratio = Math.min(logoMaxW / props.width, logoMaxH / props.height);
      const logoW = props.width * ratio;
      const logoH = props.height * ratio;
      pdf.addImage(
        details.companyLogo,
        props.fileType,
        pageWidth - sideMargin - logoW,
        8,
        logoW,
        logoH
      );
    } catch (err) {
      console.warn("Logo failed to load");
    }
  }

  pdf.setFontSize(20);
  pdf.text(details.companyName || "Company Name", sideMargin, 17);

  pdf.setFontSize(14);
  pdf.text("Risk Assessment Report", sideMargin, 26);

  // Detail lines wrap inside the space left of the logo, so a long
  // task description can't run under the logo or into the next line.
  pdf.setFontSize(11);
  const detailWidth = pageWidth - sideMargin * 2 - logoMaxW - 6;
  let headerY = 35;
  const addDetailLine = (text: string) => {
    const lines = pdf.splitTextToSize(text, detailWidth);
    pdf.text(lines, sideMargin, headerY);
    headerY += lines.length * 5.5;
  };

  addDetailLine(`Task: ${details.taskDescription || "-"}`);
  addDetailLine(
    `Assessors: ${details.assessors?.filter(Boolean).join(", ") || "-"}`
  );
  addDetailLine(`Date: ${details.assessmentDate || "-"}`);

  const tableStartY = headerY + 4;

  // ================= TABLE =================

  const tableBody = hazards.map((hazard, index) => {
    const beforeScore =
      hazard.severity !== null &&
      hazard.probability !== null
        ? calculateRiskScore(
            hazard.severity,
            hazard.probability
          )
        : "-";

    const beforeRating =
      beforeScore !== "-"
        ? calculateRiskRating(Number(beforeScore))
        : "-";

    const afterHazard =
      afterControls?.hazards?.find(
        (h) => h.id === hazard.id
      );

    const afterScore =
      afterHazard?.severity &&
      afterHazard?.probability
        ? calculateRiskScore(
            Number(afterHazard.severity),
            Number(afterHazard.probability)
          )
        : "-";

    const afterRating =
      afterScore !== "-"
        ? calculateRiskRating(Number(afterScore))
        : "-";

    return [
      index + 1,
      hazard.hazard || "-",
      hazard.risks?.join(", ") || "-",
      hazard.severity ?? "-",
      hazard.probability ?? "-",
      beforeScore,
      beforeRating,
      hazard.controls?.join(", ") || "-",
      afterHazard?.severity ?? "-",
      afterHazard?.probability ?? "-",
      afterScore,
      afterRating,
    ];
  });

  autoTable(pdf, {
  startY: tableStartY,
  head: [[
    "ID",
    "What are the Hazards and / or Aspects?",
    "What are the Risks",
    "Severity (Before)",
    "Probability (Before)",
    "Risk Score (Before)",
    "Rating (Before)",
    "Current Control Measures",
    "Severity (After)",
    "Probability (After)",
    "Risk Score (After)",
    "Rating (After)",
  ]],
  body: tableBody,
  styles: {
    fontSize: 8,
    cellPadding: 2.5,
    overflow: "linebreak",
  },
  headStyles: {
    fillColor: [40, 40, 40],
    textColor: 255,
    halign: "center",
    fontSize: 8,
  },
  bodyStyles: {
    valign: "middle",
  },
  theme: "grid",
  margin: { left: 8, right: 8 },
  columnStyles: {
    0: { halign: "center" },
    3: { halign: "center" },
    4: { halign: "center" },
    5: { halign: "center" },
    6: { halign: "center" },
    8: { halign: "center" },
    9: { halign: "center" },
    10: { halign: "center" },
    11: { halign: "center" },
  },

  // Colour the two rating columns with the shared risk colours
  // (the same ones the Methodology page shows).
  didParseCell: function (data) {
    if (data.section === "body") {
      const columnIndex = data.column.index;

      if (columnIndex === 6 || columnIndex === 11) {
        const style = riskRatingPdf(String(data.cell.raw));
        if (style) {
          data.cell.styles.fillColor = style.fill;
          data.cell.styles.textColor = style.text;
        }
      }
    }
  },
});


// ================= METHODOLOGY PAGE =================
// ================= CONTINUE AFTER TABLE =================

// Get where the table ended
let currentY = (pdf as any).lastAutoTable.finalY || 50;
const bottomMargin = 20;

// If not enough space left for methodology header + content
if (currentY + 40 > pageHeight - bottomMargin) {
  pdf.addPage();
  currentY = 20;
} else {
  currentY += 15;
}

// ================= METHODOLOGY =================

pdf.setFontSize(20);
pdf.text("Risk Assessment Methodology", 14, currentY);
currentY += 8;

pdf.setFontSize(12);
pdf.text(
  "This methodology is used to evaluate workplace hazards by determining the level of risk before and after control measures are applied.",
  14,
  currentY,
  { maxWidth: pageWidth - 28 }
);
currentY += 15;

// ===== Formula =====
pdf.setFontSize(13);
pdf.text("Risk Calculation Formula", 14, currentY);
currentY += 7;

pdf.setFontSize(12);
pdf.text(
  "Risk Score (C) = Severity (A) × Probability (B)",
  14,
  currentY
);
currentY += 12;

// ===== Severity Table =====
pdf.setFontSize(14);
pdf.text("A. Consequence (Severity)", 14, currentY);
currentY += 5;

autoTable(pdf, {
  startY: currentY,
  head: [["Weight", "Impact"]],
  body: [
    [1, "Noticeable"],
    [2, "Important"],
    [3, "Serious"],
    [4, "Very Serious"],
    [5, "Disaster"],
  ],
  styles: { fontSize: 11 },
  headStyles: { fillColor: [40, 40, 40], textColor: 255 },
  theme: "grid",
});

currentY = (pdf as any).lastAutoTable.finalY + 10;

// If probability table won't fit, move to new page
if (currentY + 50 > pageHeight - bottomMargin) {
  pdf.addPage();
  currentY = 20;
}

// ===== Probability Table =====
pdf.setFontSize(14);
pdf.text("B. Exposure (Probability)", 14, currentY);
currentY += 5;

autoTable(pdf, {
  startY: currentY,
  head: [["Weight", "Impact", "Effect"]],
  body: [
    [1, "Conceivable", "Has never happened but is possible (e.g 1 in 1000)"],
    [2, "Remotely possible", "Less possible coincidence (e.g 1 in 100)"],
    [3, "Unusual but possible", "More possible occurrence (e.g 1 in 10)"],
    [4, "Likely", "50/50 chance of occurrence"],
    [5, "Almost certain", "Most likely outcome if event occurs"],
  ],
  styles: { fontSize: 10 },
  headStyles: { fillColor: [40, 40, 40], textColor: 255 },
  theme: "grid",
});

currentY = (pdf as any).lastAutoTable.finalY + 10;

if (currentY + 40 > pageHeight - bottomMargin) {
  pdf.addPage();
  currentY = 20;
}

// ===== Risk Rating Table =====
pdf.setFontSize(14);
pdf.text("Risk Rating Categories", 14, currentY);
currentY += 5;

autoTable(pdf, {
  startY: currentY,
  head: [["Risk Category", "Risk Rating"]],
  body: RISK_RATING_LEGEND.map(({ category, range }) => [category, range]),
  styles: { fontSize: 11 },
  headStyles: { fillColor: [40, 40, 40], textColor: 255 },
  theme: "grid",

  didParseCell: function (data) {
    // Colour only the Risk Rating column (index 1) of the body rows
    if (data.section === "body" && data.column.index === 1) {
      const category = String((data.row.raw as any[])[0]);
      const style = riskRatingPdf(category);
      if (style) {
        data.cell.styles.fillColor = style.fill;
        data.cell.styles.textColor = style.text;
      }
    }
  },
});

// ================= GLOBAL FOOTER =================
const totalPages = pdf.getNumberOfPages();

for (let i = 1; i <= totalPages; i++) {
  pdf.setPage(i);

  pdf.setFontSize(9);

  // Page numbering (ALL pages)
  pdf.text(
    `Page ${i} of ${totalPages}`,
    pageWidth - 35,
    pageHeight - 5
  );
}


  return pdf;
};


const handleSaveToRegister = () => {
  const pdf = buildPDF();
  const blob = pdf.output("blob");
  onGenerate(blob);
};

const handleDownloadPDF = () => {
  const pdf = buildPDF();
  const fileName = `Risk_Assessment_${
    details.taskDescription || "Report"
  }.pdf`;
  pdf.save(fileName);
};

const handlePrintPDF = () => {
  const pdf = buildPDF();
  pdf.autoPrint();
  window.open(pdf.output("bloburl"), "_blank");
};

  const hazards = beforeControls?.hazards ?? [];

  return (
    <>
      {/* ✅ PDF CONTENT */}
      <div ref={reportRef}>
        <PageLayout
          title="Risk Assessment Report"
          description="Summary of risk assessment before and after controls."
        >
          {/* ===== Company Header ===== */}
          <div className="bg-white rounded-xl shadow p-6 mb-6 flex items-center gap-6 text-gray-900">
            {details.companyLogo && (
              <img
                src={details.companyLogo}
                alt="Company Logo"
                className="h-20 w-auto object-contain"
              />
            )}

            <div>
              <h1 className="text-2xl font-bold">
                {details.companyName || "Company Name"}
              </h1>
              <p className="text-sm text-gray-500">
                Risk Assessment Report
              </p>
            </div>
          </div>

          {/* ===== Task Details ===== */}
          <div className="bg-white rounded-xl shadow p-6 mb-6 space-y-4 text-gray-900">
            <div>
              <h2 className="font-semibold">Task / Activity</h2>
              <p>{details.taskDescription || "-"}</p>
            </div>

            <div>
              <h2 className="font-semibold">
                Persons Conducting Risk Assessment
              </h2>
              <p>
                {details.assessors?.filter(Boolean).join(", ") ||
                  "-"}
              </p>
            </div>

            <div>
              <h2 className="font-semibold">Assessment Date</h2>
              <p>{details.assessmentDate || "-"}</p>
            </div>
          </div>

          {/* ===== Table ===== */}
          <div className="overflow-x-auto">
            <table className="w-full border-collapse border border-gray-300 text-sm">
              <thead>
                <tr className="bg-gray-100 text-gray-900">
                  <th className="border p-2">Task ID</th>
                  <th className="border p-2">What are the Hazards and / or Aspects?</th>
                  <th className="border p-2">What are the Risks?</th>
                  <th className="border p-2">Severity (Before)</th>
                  <th className="border p-2">Probability (Before)</th>
                  <th className="border p-2">Score (Before)</th>
                  <th className="border p-2">Rating (Before)</th>
                  <th className="border p-2">Controls</th>
                  <th className="border p-2">Severity (After)</th>
                  <th className="border p-2">Probability (After)</th>
                  <th className="border p-2">Score (After)</th>
                  <th className="border p-2">Rating (After)</th>
                </tr>
              </thead>

              <tbody>
                {hazards.map((hazard, index) => {
                  const beforeScore =
                    hazard.severity !== null &&
                    hazard.probability !== null
                      ? calculateRiskScore(
                          hazard.severity,
                          hazard.probability
                        )
                      : null;

                  const beforeRating =
                    beforeScore !== null
                      ? calculateRiskRating(beforeScore)
                      : null;

                  const afterHazard =
                    afterControls?.hazards?.find(
                      (h) => h.id === hazard.id
                    );

                  const afterScore =
                    afterHazard?.severity &&
                    afterHazard?.probability
                      ? calculateRiskScore(
                          Number(afterHazard.severity),
                          Number(afterHazard.probability)
                        )
                      : null;

                  const afterRating =
                    afterScore !== null
                      ? calculateRiskRating(afterScore)
                      : null;

                  return (
                    <tr key={hazard.id}>
                      <td className="border p-2 text-center font-semibold">
                        {index + 1}
                      </td>
                      <td className="border p-2">
                        {hazard.hazard}
                      </td>
                      <td className="border p-2">
                        {hazard.risks?.join(", ") || "-"}
                      </td>
                      <td className="border p-2 text-center">
                        {hazard.severity ?? "-"}
                      </td>
                      <td className="border p-2 text-center">
                        {hazard.probability ?? "-"}
                      </td>
                      <td className="border p-2 text-center">
                        {beforeScore ?? "-"}
                      </td>
                      <td
                        className={`border p-2 text-center font-semibold ${
                          beforeRating
                            ? riskRatingColor(beforeRating)
                            : ""
                        }`}
                      >
                        {beforeRating ?? "-"}
                      </td>
                      <td className="border p-2">
                        {hazard.controls?.join(", ") || "-"}
                      </td>
                      <td className="border p-2 text-center">
                        {afterHazard?.severity ?? "-"}
                      </td>
                      <td className="border p-2 text-center">
                        {afterHazard?.probability ?? "-"}
                      </td>
                      <td className="border p-2 text-center">
                        {afterScore ?? "-"}
                      </td>
                      <td
                        className={`border p-2 text-center font-semibold ${
                          afterRating
                            ? riskRatingColor(afterRating)
                            : ""
                        }`}
                      >
                        {afterRating ?? "-"}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </PageLayout>
      </div>

      {/* ===== Actions ===== */}
      <div className="flex justify-between mt-6">
        <button
          onClick={onBack}
          className="px-6 py-3 bg-gray-400 text-white rounded"
        >
          Back
        </button>

        <div className="flex gap-3">

         <button
  onClick={handleSaveToRegister}
  className="px-6 py-3 bg-blue-600 text-white rounded hover:bg-blue-700"
>
  Save Assessment
</button>

<button
  onClick={handleDownloadPDF}
  className="px-6 py-3 bg-blue-600 text-white rounded"
>
  Save as PDF
</button>

<button
  onClick={handlePrintPDF}
  className="px-6 py-3 bg-green-600 text-white rounded"
>
  Print PDF
</button>

        </div>
      </div>
    </>
  );
};