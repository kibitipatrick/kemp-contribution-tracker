import React, { useEffect, useMemo, useState } from "react";
import { supabase } from "./lib/supabase";
import * as XLSX from "xlsx";
import {
  Mail,
  MessageSquare,
  Plus,
  Users,
  Wallet,
  AlertTriangle,
  CheckCircle2,
  Smartphone,
  ReceiptText,
} from "lucide-react";

const months = ["2026-01", "2026-02", "2026-03", "2026-04", "2026-05"];

const initialMembers = [];

function money(value) {
  return `KSh ${Number(value || 0).toLocaleString()}`;
}

function monthName(month) {
  const [year, value] = month.split("-");
  return new Date(Number(year), Number(value) - 1, 1).toLocaleString("en-KE", {
    month: "short",
    year: "numeric",
  });
}

function getPosition(member, settings) {
  let outstanding = 0;
  let unpaidMonths = 0;

  months.forEach((month) => {
    const expected = member.monthlyContribution || settings.monthlyContribution;
    const paid = Number(member.payments?.[month] || 0);
    const balance = Math.max(expected - paid, 0);

    outstanding += balance;
    if (balance > 0) unpaidMonths += 1;
  });

  const penalty =
    unpaidMonths >= settings.penaltyStartsAfterMonths
      ? settings.penaltyType === "percentage"
        ? outstanding * (settings.penaltyValue / 100)
        : settings.penaltyValue
      : 0;

  return {
    outstanding,
    unpaidMonths,
    penalty,
    totalPayable: outstanding + penalty,
    status: outstanding === 0 ? "Paid" : unpaidMonths >= 3 ? "Penalty Due" : "In Arrears",
  };
}

function parseMpesaMessage(message) {
  const cleanMessage = message.replace(/\s+/g, " ").trim();

  const referenceMatch = cleanMessage.match(/^([A-Z0-9]{10})\s+Confirmed/i);
  const amountMatch = cleanMessage.match(/KSH\s?([\d,]+(?:\.\d{2})?)/i);
  const accountMatch = cleanMessage.match(/account\s+([A-Z0-9-]+)/i);
  const dateTimeMatch = cleanMessage.match(
    /on\s+(\d{1,2}\/\d{1,2}\/\d{2,4})\s+at\s+([\d:]+\s?[AP]M)/i
  );
  const recipientMatch = cleanMessage.match(/sent to\s+(.+?)\s+for account/i);

  return {
    referenceNumber: referenceMatch ? referenceMatch[1].toUpperCase() : "",
    amount: amountMatch ? Number(amountMatch[1].replace(/,/g, "")) : 0,
    accountNumber: accountMatch ? accountMatch[1] : "",
    paymentDate: dateTimeMatch ? dateTimeMatch[1] : "",
    paymentTime: dateTimeMatch ? dateTimeMatch[2] : "",
    recipient: recipientMatch ? recipientMatch[1].trim() : "",
    rawMessage: message,
  };
}

function getFirstMonthWithBalance(member, settings) {
  return months.find((month) => {
    const expected = member.monthlyContribution || settings.monthlyContribution;
    const paid = Number(member.payments?.[month] || 0);
    return paid < expected;
  });
}

function getPaidUpToMonth(member, settings) {
  let paidUpTo = null;

  for (const month of months) {
    const expected = member.monthlyContribution || settings.monthlyContribution;
    const paid = Number(member.payments?.[month] || 0);

    if (paid >= expected) {
      paidUpTo = month;
    } else {
      break;
    }
  }

  return paidUpTo ? monthName(paidUpTo) : "No full month paid";
}

export default function App() {
  const [members, setMembers] = useState(initialMembers);
  const [loading, setLoading] = useState(true);
  const [selectedMemberId, setSelectedMemberId] = useState(1);
  const [loggedInMemberId, setLoggedInMemberId] = useState(1);
  const [role, setRole] = useState("Treasurer");
  const [newMember, setNewMember] = useState({ name: "", phone: "", email: "" });
  const [notice, setNotice] = useState(null);
  const [mpesaMessage, setMpesaMessage] = useState("");
  const [parsedMpesa, setParsedMpesa] = useState(null);
  const [mpesaPayments, setMpesaPayments] = useState([]);
  const [mpesaFeedback, setMpesaFeedback] = useState("");
  const [importFeedback, setImportFeedback] = useState("");

  const [settings, setSettings] = useState({
    groupName: "KEMP Contribution Tracker",
    monthlyContribution: 5000,
    penaltyStartsAfterMonths: 3,
    penaltyType: "percentage",
    penaltyValue: 5,
    chairEmail: "chairperson@example.com",
  });

  const canEdit = role === "Treasurer" || role === "Admin";
  const selectedMember = members.find((member) => member.id === Number(selectedMemberId));
  const loggedInMember = members.find((member) => member.id === Number(loggedInMemberId));

  useEffect(() => {
    fetchMembers();
  }, []);

  async function fetchMembers() {
    setLoading(true);

    const { data, error } = await supabase
      .from("members")
      .select("*")
      .order("created_at", { ascending: true });

    if (error) {
      console.error(error);
      setLoading(false);
      return;
    }

    const formattedMembers = (data || []).map((member) => ({
      id: member.id,
      name: member.full_name,
      phone: member.phone_number,
      email: member.email,
      monthlyContribution: member.monthly_contribution || 5000,
      payments: {
        "2026-01": 0,
        "2026-02": 0,
        "2026-03": 0,
        "2026-04": 0,
        "2026-05": 0,
      },
    }));

    setMembers(formattedMembers);
    setLoading(false);
  }

  const report = useMemo(() => {
    return members.map((member) => ({
      ...member,
      position: getPosition(member, settings),
      paidUpTo: getPaidUpToMonth(member, settings),
    }));
  }, [members, settings]);

  const totals = useMemo(() => {
    return report.reduce(
      (acc, member) => {
        acc.members += 1;
        acc.outstanding += member.position.outstanding;
        acc.penalties += member.position.penalty;
        acc.totalPayable += member.position.totalPayable;
        return acc;
      },
      { members: 0, outstanding: 0, penalties: 0, totalPayable: 0 }
    );
  }, [report]);

  async function addMember() {
    if (!canEdit) return;
    if (!newMember.name || !newMember.phone || !newMember.email) return;

    const { data, error } = await supabase
      .from("members")
      .insert([
        {
          full_name: newMember.name,
          phone_number: newMember.phone,
          email: newMember.email,
          monthly_contribution: settings.monthlyContribution,
        },
      ])
      .select();

    if (error) {
      console.error(error);
      return;
    }

    const createdMember = data[0];

    const member = {
      id: createdMember.id,
      name: createdMember.full_name,
      phone: createdMember.phone_number,
      email: createdMember.email,
      monthlyContribution: createdMember.monthly_contribution,
      payments: months.reduce((acc, month) => ({ ...acc, [month]: 0 }), {}),
    };

    setMembers((current) => [...current, member]);
    setSelectedMemberId(member.id);
    setLoggedInMemberId(member.id);
    setNewMember({ name: "", phone: "", email: "" });
  }

  function updatePayment(memberId, month, amount) {
    if (!canEdit) return;

    setMembers((current) =>
      current.map((member) => {
        if (member.id !== Number(memberId)) return member;
        return {
          ...member,
          payments: {
            ...member.payments,
            [month]: Number(amount || 0),
          },
        };
      })
    );
  }

  function generateNotice(member) {
    const position = getPosition(member, settings);

    const email = `Dear ${member.name},\n\nThis is to notify you that your contribution account has delayed payments.\n\nOutstanding Contribution: ${money(position.outstanding)}\nPenalty Payable: ${money(position.penalty)}\nTotal Payable: ${money(position.totalPayable)}\n\nKindly regularise your account.\n\nRegards,\nTreasurer\n${settings.groupName}\n\nCC: ${settings.chairEmail}`;

    const sms = `Dear ${member.name}, your contribution account has an outstanding balance of ${money(
      position.totalPayable
    )}. Kindly regularise your account.`;

    setNotice({ member, email, sms });
  }

  async function handleExcelImport(event) {
    const file = event.target.files && event.target.files[0];
    if (!file) return;

    if (!canEdit) {
      setImportFeedback("Only Treasurer or Admin can import contribution records.");
      return;
    }

    const reader = new FileReader();

    reader.onload = async (e) => {
      try {
        const data = new Uint8Array(e.target.result);
        const workbook = XLSX.read(data, { type: "array" });
        const firstSheetName = workbook.SheetNames[0];
        const worksheet = workbook.Sheets[firstSheetName];
        const rows = XLSX.utils.sheet_to_json(worksheet, { defval: "" });

        if (!rows.length) {
          setImportFeedback("The uploaded Excel file has no records.");
          return;
        }

        let importedCount = 0;
        const updatedMembers = [...members];

        for (const row of rows) {
          const name = row.Name || row.Member || row["Full Name"] || row.full_name || "";
          const phone = row.Phone || row["Phone Number"] || row.phone_number || "";
          const email = row.Email || row.email || "";

          if (!name) continue;

          let member = updatedMembers.find(
            (item) => item.name.toLowerCase().trim() === String(name).toLowerCase().trim()
          );

          if (!member) {
            const fallbackEmail = String(name).trim().toLowerCase().split(" ").filter(Boolean).join(".") + "@example.com";
            const { data: created, error } = await supabase
              .from("members")
              .insert([
                {
                  full_name: name,
                  phone_number: phone || "Not Provided",
                  email: email || fallbackEmail,
                  monthly_contribution: settings.monthlyContribution,
                },
              ])
              .select();

            if (error) {
              console.error(error);
              continue;
            }

            member = {
              id: created[0].id,
              name: created[0].full_name,
              phone: created[0].phone_number,
              email: created[0].email,
              monthlyContribution: created[0].monthly_contribution,
              payments: months.reduce((acc, month) => ({ ...acc, [month]: 0 }), {}),
            };

            updatedMembers.push(member);
          }

          for (const month of months) {
            const possibleKeys = [month, monthName(month), monthName(month).replace(" ", "-")];
            const matchedKey = possibleKeys.find((key) => row[key] !== undefined && row[key] !== "");

            if (matchedKey) {
              const paidAmount = Number(String(row[matchedKey]).replace(/,/g, "")) || 0;
              member.payments[month] = paidAmount;

              await supabase.from("contributions").insert([
                {
                  member_id: member.id,
                  contribution_month: month,
                  expected_amount: member.monthlyContribution || settings.monthlyContribution,
                  amount_paid: paidAmount,
                  status:
                    paidAmount >= (member.monthlyContribution || settings.monthlyContribution)
                      ? "paid"
                      : paidAmount > 0
                        ? "part-paid"
                        : "unpaid",
                },
              ]);
            }
          }

          importedCount += 1;
        }

        setMembers(updatedMembers);
        setImportFeedback(`Excel import completed. ${importedCount} member records processed.`);
      } catch (error) {
        console.error(error);
        setImportFeedback("Import failed. Please confirm the Excel format and try again.");
      }
    };

    reader.readAsArrayBuffer(file);
  }

  function exportReportsToExcel() {
    const memberProfileRows = members.map((member) => ({
      "Member Name": member.name,
      "Phone Number": member.phone,
      "Email Address": member.email,
      "Monthly Contribution": member.monthlyContribution || settings.monthlyContribution,
      "Paid Up To": getPaidUpToMonth(member, settings),
    }));

    const contributionMatrixRows = members.map((member) => {
      const row = {
        "Member Name": member.name,
        "Phone Number": member.phone,
        "Email Address": member.email,
        "Monthly Contribution": member.monthlyContribution || settings.monthlyContribution,
        "Paid Up To": getPaidUpToMonth(member, settings),
      };

      months.forEach((month) => {
        row[monthName(month)] = Number(member.payments?.[month] || 0);
      });

      return row;
    });

    const arrearsRows = report.map((member) => ({
      "Member Name": member.name,
      "Phone Number": member.phone,
      "Email Address": member.email,
      "Paid Up To": member.paidUpTo,
      "Unpaid Months": member.position.unpaidMonths,
      "Outstanding Contribution": member.position.outstanding,
      "Penalty": member.position.penalty,
      "Total Payable": member.position.totalPayable,
      "Status": member.position.status,
    }));

    const mpesaRows = mpesaPayments.map((payment) => ({
      "Member Name": payment.memberName,
      "M-Pesa Reference": payment.referenceNumber,
      "Amount": payment.amount,
      "Account Number": payment.accountNumber,
      "Payment Date": payment.paymentDate,
      "Payment Time": payment.paymentTime,
      "Recipient": payment.recipient,
      "Status": payment.status,
      "Unapplied Balance": payment.unappliedBalance,
      "Submitted At": payment.submittedAt,
    }));

    const dashboardRows = [
      { Indicator: "Total Members", Value: totals.members },
      { Indicator: "Total Outstanding", Value: totals.outstanding },
      { Indicator: "Total Penalties", Value: totals.penalties },
      { Indicator: "Total Payable", Value: totals.totalPayable },
      { Indicator: "Report Generated On", Value: new Date().toLocaleString() },
    ];

    const workbook = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(workbook, XLSX.utils.json_to_sheet(dashboardRows), "Dashboard");
    XLSX.utils.book_append_sheet(workbook, XLSX.utils.json_to_sheet(memberProfileRows), "Member Profiles");
    XLSX.utils.book_append_sheet(workbook, XLSX.utils.json_to_sheet(contributionMatrixRows), "Contribution Matrix");
    XLSX.utils.book_append_sheet(workbook, XLSX.utils.json_to_sheet(arrearsRows), "Arrears Summary");
    XLSX.utils.book_append_sheet(workbook, XLSX.utils.json_to_sheet(mpesaRows), "M-Pesa Log");

    const fileDate = new Date().toISOString().slice(0, 10);
    XLSX.writeFile(workbook, "KEMP_Contribution_Report_" + fileDate + ".xlsx");
  }

  function exportMemberStatement(member) {
    const position = getPosition(member, settings);
    const paymentRows = months.map((month) => {
      const expected = member.monthlyContribution || settings.monthlyContribution;
      const paid = Number(member.payments?.[month] || 0);
      return {
        Month: monthName(month),
        Expected: expected,
        Paid: paid,
        Balance: Math.max(expected - paid, 0),
        Status: paid >= expected ? "Paid" : paid > 0 ? "Part-paid" : "Unpaid",
      };
    });

    const summaryRows = [
      { Item: "Member Name", Value: member.name },
      { Item: "Phone Number", Value: member.phone },
      { Item: "Email Address", Value: member.email },
      { Item: "Paid Up To", Value: getPaidUpToMonth(member, settings) },
      { Item: "Outstanding Contribution", Value: position.outstanding },
      { Item: "Penalty", Value: position.penalty },
      { Item: "Total Payable", Value: position.totalPayable },
      { Item: "Status", Value: position.status },
      { Item: "Statement Generated On", Value: new Date().toLocaleString() },
    ];

    const workbook = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(workbook, XLSX.utils.json_to_sheet(summaryRows), "Statement Summary");
    XLSX.utils.book_append_sheet(workbook, XLSX.utils.json_to_sheet(paymentRows), "Monthly Payments");

    const fileDate = new Date().toISOString().slice(0, 10);
    const safeName = member.name.split(" ").join("_");
    XLSX.writeFile(workbook, safeName + "_Statement_" + fileDate + ".xlsx");
  }

  function previewMpesaMessage() {
    const parsed = parseMpesaMessage(mpesaMessage);
    setParsedMpesa(parsed);

    if (!parsed.referenceNumber || !parsed.amount) {
      setMpesaFeedback("The message could not be read fully. Confirm the M-Pesa reference number and amount are present.");
      return;
    }

    setMpesaFeedback("M-Pesa message read successfully. Review the details before posting payment.");
  }

  async function postMpesaPayment() {
    const parsed = parsedMpesa || parseMpesaMessage(mpesaMessage);
    const member = loggedInMember;

    if (!member) {
      setMpesaFeedback("No member account selected.");
      return;
    }

    if (!parsed.referenceNumber || !parsed.amount) {
      setMpesaFeedback("Payment not posted. The reference number or amount is missing.");
      return;
    }

    const duplicate = mpesaPayments.some((payment) => payment.referenceNumber === parsed.referenceNumber);
    if (duplicate) {
      setMpesaFeedback("Payment not posted. This M-Pesa reference number has already been submitted.");
      return;
    }

    let remainingAmount = parsed.amount;
    const updatedPayments = { ...member.payments };

    for (const month of months) {
      if (remainingAmount <= 0) break;

      const expected = member.monthlyContribution || settings.monthlyContribution;
      const alreadyPaid = Number(updatedPayments[month] || 0);
      const balance = Math.max(expected - alreadyPaid, 0);

      if (balance > 0) {
        const amountToApply = Math.min(balance, remainingAmount);
        updatedPayments[month] = alreadyPaid + amountToApply;
        remainingAmount -= amountToApply;
      }
    }

    setMembers((current) =>
      current.map((item) => {
        if (item.id !== member.id) return item;
        return { ...item, payments: updatedPayments };
      })
    );

    await supabase.from("mpesa_payments").insert([
      {
        member_id: member.id,
        reference_number: parsed.referenceNumber,
        amount: parsed.amount,
        account_number: parsed.accountNumber,
        payment_date: parsed.paymentDate,
        payment_time: parsed.paymentTime,
        recipient: parsed.recipient,
        raw_message: parsed.rawMessage,
        unapplied_balance: remainingAmount,
      },
    ]);

    setMpesaPayments((current) => [
      ...current,
      {
        ...parsed,
        memberId: member.id,
        memberName: member.name,
        postedAmount: parsed.amount,
        unappliedBalance: remainingAmount,
        status: remainingAmount > 0 ? "Partly applied with excess" : "Applied",
        submittedAt: new Date().toLocaleString(),
      },
    ]);

    setMpesaFeedback(
      remainingAmount > 0
        ? `Payment posted. ${money(remainingAmount)} remains as excess/unallocated amount.`
        : "Payment posted successfully and allocated to outstanding months."
    );

    setParsedMpesa(null);
    setMpesaMessage("");
  }

  if (loading) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-slate-100">
        <div className="rounded-xl bg-white p-6 shadow">
          <p className="text-lg font-semibold">Loading contribution tracker...</p>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-slate-100 p-3 sm:p-4 md:p-8">
      <div className="mx-auto max-w-7xl space-y-6">
        <div className="flex flex-col gap-4 md:flex-row md:items-center md:justify-between">
          <div>
            <h1 className="text-2xl font-bold leading-tight text-slate-900 sm:text-3xl">Members Contribution Tracker</h1>
            <p className="mt-1 text-sm text-slate-600 sm:text-base">Track member payments, arrears, penalties, SMS alerts and email notices.</p>
          </div>

          <div className="rounded-xl bg-white p-4 shadow-sm">
            <label className="text-sm text-slate-500">Active Role</label>
            <select className="mt-1 w-full rounded-lg border p-2" value={role} onChange={(e) => setRole(e.target.value)}>
              <option>Treasurer</option>
              <option>Admin</option>
              <option>Chairperson</option>
              <option>Member</option>
            </select>
          </div>
        </div>

        <div className="rounded-2xl bg-white p-5 shadow-sm">
          <div className="flex flex-col gap-4 md:flex-row md:items-center md:justify-between">
            <div>
              <h2 className="text-xl font-semibold">Reporting Engine</h2>
              <p className="text-sm text-slate-600">Generate Excel reports for audit, meetings, arrears review and member statements.</p>
            </div>
            <div className="flex flex-col gap-2 sm:flex-row">
              <button className="w-full rounded-lg bg-slate-900 px-4 py-3 text-white sm:w-auto sm:py-2" onClick={exportReportsToExcel}>
                Export Full Excel Report
              </button>
              {selectedMember && (
                <button className="w-full rounded-lg border px-4 py-3 sm:w-auto sm:py-2" onClick={() => exportMemberStatement(selectedMember)}>
                  Export Selected Member Statement
                </button>
              )}
            </div>
          </div>
        </div>

        <div className="grid gap-4 md:grid-cols-4">
          <div className="rounded-2xl bg-white p-5 shadow-sm">
            <div className="flex items-center justify-between text-slate-500">
              <span>Members</span>
              <Users />
            </div>
            <p className="mt-3 text-2xl font-bold">{totals.members}</p>
          </div>

          <div className="rounded-2xl bg-white p-5 shadow-sm">
            <div className="flex items-center justify-between text-slate-500">
              <span>Outstanding</span>
              <Wallet />
            </div>
            <p className="mt-3 text-2xl font-bold text-red-700">{money(totals.outstanding)}</p>
          </div>

          <div className="rounded-2xl bg-white p-5 shadow-sm">
            <div className="flex items-center justify-between text-slate-500">
              <span>Penalties</span>
              <AlertTriangle />
            </div>
            <p className="mt-3 text-2xl font-bold text-amber-700">{money(totals.penalties)}</p>
          </div>

          <div className="rounded-2xl bg-white p-5 shadow-sm">
            <div className="flex items-center justify-between text-slate-500">
              <span>Total Payable</span>
              <CheckCircle2 />
            </div>
            <p className="mt-3 text-2xl font-bold">{money(totals.totalPayable)}</p>
          </div>
        </div>

        <div className="rounded-2xl bg-white p-5 shadow-sm">
          <h2 className="mb-2 text-xl font-semibold">Import Previous Contributions from Excel</h2>
          <p className="mb-4 text-sm text-slate-600">
            Upload the approved contribution matrix to capture previous months or years. The system reads member names and monthly contribution amounts from the first worksheet.
          </p>

          <div className="grid gap-4 md:grid-cols-2">
            <div>
              <input
                type="file"
                accept=".xlsx,.xls,.csv"
                className="w-full rounded-lg border p-2"
                onChange={handleExcelImport}
                disabled={!canEdit}
              />
              {!canEdit && <p className="mt-2 text-sm text-red-600">Only Treasurer or Admin can import records.</p>}
            </div>
            <div className="rounded-lg bg-slate-100 p-3 text-sm text-slate-700">
              Expected columns: Name, Phone, Email, and month columns such as 2026-01, Jan 2026, Feb 2026, etc.
            </div>
          </div>

          {importFeedback && <p className="mt-4 rounded-lg bg-slate-100 p-3 text-sm text-slate-700">{importFeedback}</p>}
        </div>

        <div className="grid gap-6 lg:grid-cols-3">
          <div className="rounded-2xl bg-white p-5 shadow-sm">
            <h2 className="mb-4 text-xl font-semibold">Add Member</h2>
            <div className="space-y-3">
              <input
                className="w-full rounded-lg border p-2"
                placeholder="Full name"
                value={newMember.name}
                onChange={(e) => setNewMember({ ...newMember, name: e.target.value })}
              />
              <input
                className="w-full rounded-lg border p-2"
                placeholder="Phone number"
                value={newMember.phone}
                onChange={(e) => setNewMember({ ...newMember, phone: e.target.value })}
              />
              <input
                className="w-full rounded-lg border p-2"
                placeholder="Email address"
                value={newMember.email}
                onChange={(e) => setNewMember({ ...newMember, email: e.target.value })}
              />
              <button
                className="flex w-full items-center justify-center gap-2 rounded-lg bg-slate-900 px-4 py-2 text-white disabled:bg-slate-400"
                onClick={addMember}
                disabled={!canEdit}
              >
                <Plus size={18} /> Add Member
              </button>
              {!canEdit && <p className="text-sm text-red-600">Only Treasurer or Admin can update records.</p>}
            </div>
          </div>

          <div className="rounded-2xl bg-white p-5 shadow-sm lg:col-span-2">
            <div className="mb-4 flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
              <h2 className="text-xl font-semibold">Update Contributions</h2>
              <select className="rounded-lg border p-2" value={selectedMemberId} onChange={(e) => setSelectedMemberId(e.target.value)}>
                {members.map((member) => (
                  <option key={member.id} value={member.id}>
                    {member.name}
                  </option>
                ))}
              </select>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full min-w-[650px] text-left text-sm">
                <thead>
                  <tr className="border-b text-slate-500">
                    <th className="py-3">Month</th>
                    <th>Expected</th>
                    <th>Paid</th>
                    <th>Balance</th>
                    <th>Status</th>
                  </tr>
                </thead>
                <tbody>
                  {selectedMember &&
                    months.map((month) => {
                      const expected = selectedMember.monthlyContribution;
                      const paid = selectedMember.payments[month] || 0;
                      const balance = Math.max(expected - paid, 0);

                      return (
                        <tr key={month} className="border-b">
                          <td className="py-3 font-medium">{monthName(month)}</td>
                          <td>{money(expected)}</td>
                          <td>
                            <input
                              className="w-32 rounded-lg border p-2"
                              type="number"
                              value={paid}
                              disabled={!canEdit}
                              onChange={(e) => updatePayment(selectedMember.id, month, e.target.value)}
                            />
                          </td>
                          <td>{money(balance)}</td>
                          <td>{balance === 0 ? <span className="text-green-700">Paid</span> : <span className="text-red-700">Pending</span>}</td>
                        </tr>
                      );
                    })}
                </tbody>
              </table>
            </div>
          </div>
        </div>

        <div className="rounded-2xl bg-white p-5 shadow-sm">
          <div className="mb-4 flex items-center gap-2">
            <Smartphone className="text-slate-700" />
            <h2 className="text-xl font-semibold">M-Pesa Message Payment Input</h2>
          </div>

          <div className="grid gap-4 lg:grid-cols-3">
            <div>
              <label className="text-sm font-medium text-slate-600">Member submitting payment</label>
              <select
                className="mt-1 w-full rounded-lg border p-2"
                value={loggedInMemberId}
                onChange={(e) => setLoggedInMemberId(Number(e.target.value))}
              >
                {members.map((member) => (
                  <option key={member.id} value={member.id}>
                    {member.name}
                  </option>
                ))}
              </select>
              <p className="mt-2 text-xs text-slate-500">
                In the final app, this will come automatically from the logged-in member account.
              </p>
            </div>

            <div className="lg:col-span-2">
              <label className="text-sm font-medium text-slate-600">Paste M-Pesa confirmation message</label>
              <textarea
                className="mt-1 min-h-40 w-full rounded-lg border p-3 text-base"
                placeholder="Example: UECMO3P1QK Confirmed. KSH5,000.00 sent to SANLAM UNIT TRUST for account 23081 on 12/5/26 at 10:05 PM..."
                value={mpesaMessage}
                onChange={(e) => setMpesaMessage(e.target.value)}
              />

              <div className="mt-3 flex flex-col gap-2 sm:flex-row">
                <button className="w-full rounded-lg border px-4 py-3 sm:w-auto sm:py-2" onClick={previewMpesaMessage}>
                  Preview Details
                </button>
                <button className="w-full rounded-lg bg-slate-900 px-4 py-3 text-white sm:w-auto sm:py-2" onClick={postMpesaPayment}>
                  Post Payment
                </button>
              </div>

              {mpesaFeedback && <p className="mt-3 rounded-lg bg-slate-100 p-3 text-sm text-slate-700">{mpesaFeedback}</p>}
            </div>
          </div>

          {parsedMpesa && (
            <div className="mt-5 rounded-xl border bg-slate-50 p-4">
              <h3 className="mb-3 flex items-center gap-2 font-semibold">
                <ReceiptText size={18} /> Extracted M-Pesa Details
              </h3>
              <div className="grid gap-3 text-sm md:grid-cols-3">
                <p><strong>Reference:</strong> {parsedMpesa.referenceNumber || "Not found"}</p>
                <p><strong>Amount:</strong> {money(parsedMpesa.amount)}</p>
                <p><strong>Account:</strong> {parsedMpesa.accountNumber || "Not found"}</p>
                <p><strong>Date:</strong> {parsedMpesa.paymentDate || "Not found"}</p>
                <p><strong>Time:</strong> {parsedMpesa.paymentTime || "Not found"}</p>
                <p><strong>Recipient:</strong> {parsedMpesa.recipient || "Not found"}</p>
              </div>
            </div>
          )}
        </div>

        <div className="rounded-2xl bg-white p-4 shadow-sm sm:p-5">
          <h2 className="mb-4 text-xl font-semibold">Member Report</h2>

          <div className="space-y-3 md:hidden">
            {report.map((member) => (
              <div key={member.id} className="rounded-xl border bg-white p-4 shadow-sm">
                <div className="mb-3 flex items-start justify-between gap-3">
                  <div>
                    <p className="font-semibold text-slate-900">{member.name}</p>
                    <p className="text-xs text-slate-500">{member.phone}</p>
                    <p className="text-xs text-slate-500">{member.email}</p>
                  </div>
                  <span className={member.position.status === "Paid" ? "rounded-full bg-green-100 px-2 py-1 text-xs text-green-700" : member.position.status === "Penalty Due" ? "rounded-full bg-red-100 px-2 py-1 text-xs text-red-700" : "rounded-full bg-amber-100 px-2 py-1 text-xs text-amber-700"}>
                    {member.position.status}
                  </span>
                </div>

                <div className="grid grid-cols-2 gap-3 text-sm">
                  <div className="rounded-lg bg-slate-50 p-3">
                    <p className="text-xs text-slate-500">Paid Up To</p>
                    <p className="font-semibold">{member.paidUpTo}</p>
                  </div>
                  <div className="rounded-lg bg-slate-50 p-3">
                    <p className="text-xs text-slate-500">Unpaid Months</p>
                    <p className="font-semibold">{member.position.unpaidMonths}</p>
                  </div>
                  <div className="rounded-lg bg-slate-50 p-3">
                    <p className="text-xs text-slate-500">Outstanding</p>
                    <p className="font-semibold text-red-700">{money(member.position.outstanding)}</p>
                  </div>
                  <div className="rounded-lg bg-slate-50 p-3">
                    <p className="text-xs text-slate-500">Penalty</p>
                    <p className="font-semibold text-amber-700">{money(member.position.penalty)}</p>
                  </div>
                </div>

                <div className="mt-3 rounded-lg bg-slate-900 p-3 text-white">
                  <p className="text-xs opacity-80">Total Payable</p>
                  <p className="text-lg font-bold">{money(member.position.totalPayable)}</p>
                </div>

                <div className="mt-3 grid grid-cols-2 gap-2">
                  <button
                    className="rounded-lg border px-3 py-3 text-sm disabled:opacity-50"
                    onClick={() => generateNotice(member)}
                    disabled={member.position.outstanding === 0}
                  >
                    Notify
                  </button>
                  <button className="rounded-lg border px-3 py-3 text-sm" onClick={() => exportMemberStatement(member)}>
                    Statement
                  </button>
                </div>
              </div>
            ))}
          </div>

          <div className="hidden overflow-x-auto md:block">
            <table className="w-full min-w-[850px] text-left text-sm">
              <thead>
                <tr className="border-b text-slate-500">
                  <th className="py-3">Member</th>
                  <th>Phone</th>
                  <th>Email</th>
                  <th>Paid Up To</th>
                  <th>Unpaid Months</th>
                  <th>Outstanding</th>
                  <th>Penalty</th>
                  <th>Total Payable</th>
                  <th>Status</th>
                  <th>Action</th>
                  <th>Statement</th>
                </tr>
              </thead>
              <tbody>
                {report.map((member) => (
                  <tr key={member.id} className="border-b">
                    <td className="py-3 font-medium">{member.name}</td>
                    <td>{member.phone}</td>
                    <td>{member.email}</td>
                    <td>{member.paidUpTo}</td>
                    <td>{member.position.unpaidMonths}</td>
                    <td>{money(member.position.outstanding)}</td>
                    <td>{money(member.position.penalty)}</td>
                    <td className="font-semibold">{money(member.position.totalPayable)}</td>
                    <td>{member.position.status}</td>
                    <td>
                      <button
                        className="rounded-lg border px-3 py-1"
                        onClick={() => generateNotice(member)}
                        disabled={member.position.outstanding === 0}
                      >
                        Notify
                      </button>
                    </td>
                    <td>
                      <button className="rounded-lg border px-3 py-1" onClick={() => exportMemberStatement(member)}>
                        Export
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>

        <div className="rounded-2xl bg-white p-4 shadow-sm sm:p-5">
          <h2 className="mb-4 text-xl font-semibold">M-Pesa Submission Log</h2>
          {mpesaPayments.length > 0 && (
            <div className="space-y-3 md:hidden">
              {mpesaPayments.map((payment) => (
                <div key={payment.referenceNumber} className="rounded-xl border p-4">
                  <div className="mb-2 flex items-start justify-between gap-3">
                    <div>
                      <p className="font-semibold">{payment.memberName}</p>
                      <p className="text-xs text-slate-500">Ref: {payment.referenceNumber}</p>
                    </div>
                    <p className="font-bold text-slate-900">{money(payment.amount)}</p>
                  </div>
                  <div className="grid grid-cols-2 gap-2 text-xs text-slate-600">
                    <p><strong>Account:</strong> {payment.accountNumber}</p>
                    <p><strong>Date:</strong> {payment.paymentDate}</p>
                    <p><strong>Time:</strong> {payment.paymentTime}</p>
                    <p><strong>Status:</strong> {payment.status}</p>
                  </div>
                </div>
              ))}
            </div>
          )}
          {mpesaPayments.length === 0 ? (
            <p className="text-sm text-slate-500">No M-Pesa payments posted yet.</p>
          ) : (
            <div className="hidden overflow-x-auto md:block">
              <table className="w-full min-w-[900px] text-left text-sm">
                <thead>
                  <tr className="border-b text-slate-500">
                    <th className="py-3">Member</th>
                    <th>Reference</th>
                    <th>Amount</th>
                    <th>Account</th>
                    <th>Date</th>
                    <th>Time</th>
                    <th>Status</th>
                    <th>Excess</th>
                  </tr>
                </thead>
                <tbody>
                  {mpesaPayments.map((payment) => (
                    <tr key={payment.referenceNumber} className="border-b">
                      <td className="py-3 font-medium">{payment.memberName}</td>
                      <td>{payment.referenceNumber}</td>
                      <td>{money(payment.amount)}</td>
                      <td>{payment.accountNumber}</td>
                      <td>{payment.paymentDate}</td>
                      <td>{payment.paymentTime}</td>
                      <td>{payment.status}</td>
                      <td>{money(payment.unappliedBalance)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>

        {notice && (
          <div className="grid gap-4 lg:grid-cols-2">
            <div className="rounded-2xl bg-white p-5 shadow-sm">
              <h2 className="mb-3 flex items-center gap-2 text-xl font-semibold">
                <Mail /> Email Notice
              </h2>
              <p className="text-sm text-slate-500">To: {notice.member.email}</p>
              <p className="text-sm text-slate-500">CC: {settings.chairEmail}</p>
              <pre className="mt-3 whitespace-pre-wrap rounded-lg bg-slate-100 p-3 text-sm">{notice.email}</pre>
            </div>

            <div className="rounded-2xl bg-white p-5 shadow-sm">
              <h2 className="mb-3 flex items-center gap-2 text-xl font-semibold">
                <MessageSquare /> SMS Alert
              </h2>
              <p className="text-sm text-slate-500">To: {notice.member.phone}</p>
              <pre className="mt-3 whitespace-pre-wrap rounded-lg bg-slate-100 p-3 text-sm">{notice.sms}</pre>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
