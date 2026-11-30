import { Component, OnInit, OnDestroy, HostListener } from '@angular/core';
import { ActivatedRoute } from '@angular/router';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { forkJoin, of, switchMap } from 'rxjs';
import { catchError } from 'rxjs/operators';
import { HttpClient } from '@angular/common/http';
import { ApiService } from '../../../../core/services/api.service';
import { environment } from '../../../../../environments/environment';
import { DomSanitizer, SafeResourceUrl } from '@angular/platform-browser';

@Component({
  selector: 'app-appointment-approval',
  standalone: true,
  imports: [CommonModule, FormsModule],
  templateUrl: './appointment-approval.component.html',
  styleUrl: './appointment-approval.component.scss'
})
export class AppointmentApprovalComponent implements OnInit, OnDestroy {
  seqIdEnc: string = '';   // encrypted SEQ_ID from URL ?enc=
  seqId: string = '';      // plain SEQ_ID from API response (for actions)
  hostIc: string = '';
  hostSeqId: string | number = 123;

  appointmentData: any = null;
  clientConfig: any = null;
  companyLogo: string = '';
  companyName: string = '';
  visitorImg: string = '';
  questionnaireData: any[] = [];
  // questionnaireData split by IsSafetyBriefQuest, same grouping as the questionnaire step.
  safetyBriefQna: any[] = [];
  generalQna: any[] = [];
  docsData: any[] = [];
  itemsData: any[] = [];
  ndaDoc: string = '';
  ndaFileName: string = '';
  ndaUrl: SafeResourceUrl = '';
  itemCaptions = { desc: 'Equipment Detail', serial: 'Serial Number', type: 'Type' };
  approvalSteps: any[] = [];
  udfCaptionMap: { [formControlName: string]: string } = {};

  xyzBy: string | number | null = null;
  refApptApprovalLevelSeqId: number | null = null;

  isLoading = true;
  isSubmitting = false;
  errorMessage = '';

  rejectRemarks = '';
  showRejectError = false;

  resubmitRemarks = '';

  /** 'approved' | 'rejected' | 'resubmit' | '' */
  actionResult = '';

  /** Which modal is being rendered (controls @if in template) */
  pendingModal: string | null = null;
  /** Which modal has is-open class (controls CSS transition) */
  activeModal: string | null = null;

  private openTimer: any = null;
  private closeTimer: any = null;

  private ndaBlobUrl = '';

  constructor(private route: ActivatedRoute, private apiService: ApiService, private sanitizer: DomSanitizer, private http: HttpClient) {}

  ngOnInit() {
    this.seqIdEnc  = (this.route.snapshot.queryParamMap.get('enc') || '').replace(/ /g, '+');
    this.hostIc    = this.route.snapshot.queryParamMap.get('ic')    ||
                     this.route.snapshot.queryParamMap.get('token') || '';
    this.hostSeqId = this.route.snapshot.queryParamMap.get('hseq') || 123;
    this.loadData();
  }

  ngOnDestroy() {
    document.body.style.overflow = '';
    clearTimeout(this.openTimer);
    clearTimeout(this.closeTimer);
    if (this.ndaBlobUrl) { URL.revokeObjectURL(this.ndaBlobUrl); }
  }

  loadData() {
    this.isLoading = true;
    forkJoin({
      config: this.apiService.GetCustomClientConfigData(this.hostSeqId),
      detail: this.apiService.GetAppointmentDetailBySeqId(this.seqIdEnc)
    }).pipe(
      switchMap((res: any) => {
        this.clientConfig    = res.config?.Table1?.[0] || null;
        this.appointmentData = res.detail?.Table1?.[0] || null;
        this.companyLogo     = res.detail?.Table4?.[0]?.CompanyLogo || '';
        this.companyName     = res.detail?.Table4?.[0]?.CompanyName || res.detail?.Table4?.[0]?.Name ||
                               this.clientConfig?.CompanyName || this.clientConfig?.ClientName || this.clientConfig?.Company || '';
        const rawImg = res.detail?.Table3?.[0]?.VisitorImg || '';
        this.visitorImg = rawImg
          ? (rawImg.startsWith('data:') || rawImg.startsWith('http') ? rawImg : 'data:image/jpeg;base64,' + rawImg)
          : '';
        this.approvalSteps = res.detail?.Table5 || res.detail?.Table2 || [];
        this.seqId  = String(this.appointmentData?.SEQ_ID || '');
        // No fallback: XYZHo must carry the encrypted IC, never the plaintext
        // `ic`/`token` query param.
        this.hostIc = this.appointmentData?.EnSTAFF_IC || '';
        this.xyzBy = this.appointmentData?.EnCreatedBy ?? null;
        this.refApptApprovalLevelSeqId = this.appointmentData?.RefApptApprovalLevelSeqId ?? null;

        const branchConfig = res.detail?.Table4?.[0] || {};
        const branchId = this.appointmentData?.RefBranchSeqId
          || this.appointmentData?.BranchSeqId
          || this.appointmentData?.Branch
          || this.appointmentData?.BRANCH_ID
          || branchConfig?.RefBranchSeqId
          || branchConfig?.BranchSeqId
          || branchConfig?.SeqId
          || this.clientConfig?.BranchSeqId
          || this.clientConfig?.RefBranchSeqId
          || this.clientConfig?.SeqId
          || '';
        console.log('[UDF] branchId resolved:', branchId,
          '\n  appointmentData keys:', Object.keys(this.appointmentData || {}),
          '\n  clientConfig keys:', Object.keys(this.clientConfig || {}),
          '\n  branchConfig keys:', Object.keys(branchConfig));

        return forkJoin({
          docs:  this.apiService.GetVisitorDocsBySeqId(this.seqId).pipe(catchError(() => of(null))),
          items: this.apiService.GetVisitorItemChecklistBySeqId(this.seqId).pipe(catchError(() => of(null))),
          qna:   this.apiService.GetVisitorQuestionariesByAppointmentId(this.seqId).pipe(catchError(() => of(null))),
          nda:   this.apiService.GetVisitorNDABySeqId(this.seqId).pipe(catchError(() => of(null))),
          udf:   branchId ? this.apiService.GetUDFDetails(branchId).pipe(catchError(() => of(null))) : of(null)
        });
      })
    ).subscribe({
      next: (res: any) => {
        this.questionnaireData = res.qna?.Table  || [];
        // The flag may arrive as true / 1 / "true" — anything else is a general question.
        const isSafety = (q: any) => q.IsSafetyBriefQuest === true || q.IsSafetyBriefQuest === 1 || q.IsSafetyBriefQuest === 'true';
        this.safetyBriefQna = this.questionnaireData.filter(isSafety);
        this.generalQna = this.questionnaireData.filter((q: any) => !isSafety(q));
        console.log('[approval] questionnaire rows:', this.questionnaireData.length,
          '| safety:', this.safetyBriefQna.length, '| general:', this.generalQna.length,
          '| has IsSafetyBriefQuest:', this.questionnaireData.some((q: any) => 'IsSafetyBriefQuest' in q));
        this.docsData        = res.docs?.Table1 || res.docs?.Table  || [];
        this.itemsData       = res.items?.Table || [];
        this.udfCaptionMap = {};
        (res.udf?.Table || []).forEach((udf: any) => {
          if (udf.formControlName) {
            this.udfCaptionMap[udf.formControlName] = udf.Caption || udf.UDFName;
          }
        });
        const ndaRecord = res.nda?.Table?.[0] || null;
        this.ndaDoc = ndaRecord?.NDADocument || '';
        this.ndaFileName = ndaRecord?.Caption || ndaRecord?.FileName || ndaRecord?.DocumentName || ndaRecord?.NDAFileName || this.getDocFileName(this.ndaDoc);
        if (this.ndaDoc) {
          const base = environment.apiURL.replace(/\/api\/vims$/i, '');
          const url = base + '/' + this.ndaDoc.replace(/\\/g, '/');
          this.ndaUrl = this.sanitizer.bypassSecurityTrustResourceUrl(url);
          this.http.get(url, { responseType: 'blob' }).subscribe({
            next: (blob) => {
              if (this.ndaBlobUrl) { URL.revokeObjectURL(this.ndaBlobUrl); }
              this.ndaBlobUrl = URL.createObjectURL(blob);
            },
            error: () => { this.ndaBlobUrl = ''; }
          });
        }
        const settingRaw = res.items?.Table1?.[0]?.SettingDetail;
        if (settingRaw) {
          try {
            const s = JSON.parse(settingRaw);
            this.itemCaptions = {
              desc:   s.MItemDescCaption  || 'Equipment Detail',
              serial: s.MSerialNoCaption  || 'Serial Number',
              type:   s.MTypeCaption      || 'Type'
            };
          } catch {}
        }
        this.isLoading = false;
      },
      error: () => {
        this.errorMessage = 'Failed to load appointment details.';
        this.isLoading = false;
      }
    });
  }

  getDocFileName(docPath: string): string {
    if (!docPath) return 'Document';
    const parts = docPath.replace(/\\/g, '/').split('/');
    return parts[parts.length - 1] || 'Document';
  }

  getDocUrl(doc: any): string {
    const path = doc.FilePath || doc.FileUrl || doc.DocPath;
    if (!path) return '';
    if (path.startsWith('http')) return path;
    const base = environment.apiURL.replace(/\/app\/api\/vims$/i, '');
    return base + '/fs/' + path.replace(/\\/g, '/');
  }

  getQnaOptions(item: any): { label: string; index: number; isSelected: boolean; isCorrect: boolean }[] {
    const selected = (item.Answer || '').split(',').map((s: string) => s.trim()).filter(Boolean);
    const correct  = (item.CrtAnswers || '').split(',').map((s: string) => s.trim()).filter(Boolean);
    const opts = [];
    for (let i = 1; i <= 4; i++) {
      const rawLabel = item['Option' + i];
      if (!rawLabel) continue;
      const optionText = String(rawLabel);
      const label = optionText.length > 100 ? optionText.substring(0, 100) + '...' : optionText;
      opts.push({ label, index: i, isSelected: selected.includes(String(i)), isCorrect: correct.includes(String(i)) });
    }
    return opts;
  }

  truncateAnswerLabel(value: unknown): string {
    const text = String(value ?? '');
    return text.length > 100 ? text.substring(0, 100) + '...' : text;
  }

  /**
   * Safety assessment score from GetVisitorQuestionariesByAppointmentId. The API repeats
   * TotalQuestions / CorrectAnswers / ScorePercent on every row, so read the first row
   * that carries them. Null when there are no gradable questions.
   */
  get qnaScore(): { percent: number; correct: number; total: number } | null {
    const row = this.questionnaireData.find((q: any) => Number(q?.TotalQuestions) > 0);
    if (!row) return null;
    return {
      percent: Number(row.ScorePercent) || 0,
      correct: Number(row.CorrectAnswers) || 0,
      total: Number(row.TotalQuestions),
    };
  }

  isQnaCorrect(item: any): boolean {
    const selected = (item.Answer || '').split(',').map((s: string) => s.trim()).filter(Boolean);
    const correct  = (item.CrtAnswers || '').split(',').map((s: string) => s.trim()).filter(Boolean);
    return selected.length > 0 && selected.every((s: string) => correct.includes(s));
  }

  formatDate(dateStr: string): string {
    if (!dateStr) return '';
    const d = new Date(dateStr);
    return d.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' });
  }

  formatTime(dateStr: string): string {
    if (!dateStr) return '';
    const d = new Date(dateStr);
    return d.toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit', hour12: true });
  }

  approve() {
    if (this.isSubmitting) return;
    this.isSubmitting = true;
    this.apiService.AppointmentApprovalByVisitor(
      this.seqId, 'Approved', this.hostIc, '', '', this.hostSeqId, this.xyzBy, this.refApptApprovalLevelSeqId
    ).subscribe({
      next: () => {
        this.isSubmitting = false;
        this.actionResult = 'approved';
        setTimeout(() => window.location.reload(), 1500);
      },
      error: () => {
        this.isSubmitting = false;
        this.errorMessage = 'Approval failed. Please try again.';
      }
    });
  }

  reject() {
    if (!this.rejectRemarks.trim()) { this.showRejectError = true; return; }
    if (this.isSubmitting) return;
    this.showRejectError = false;
    this.isSubmitting = true;
    this.apiService.AppointmentApprovalByVisitor(
      this.seqId, 'Cancelled', this.hostIc, this.rejectRemarks, 'Rejected', this.hostSeqId, this.xyzBy, this.refApptApprovalLevelSeqId
    ).subscribe({
      next: () => {
        this.isSubmitting = false;
        this.actionResult = 'rejected';
        setTimeout(() => window.location.reload(), 1500);
      },
      error: () => {
        this.isSubmitting = false;
        this.errorMessage = 'Rejection failed. Please try again.';
      }
    });
  }

  resubmit() {
    if (this.isSubmitting) return;
    this.isSubmitting = true;
    this.apiService.RequestResubmitAppointmentData(this.seqId, this.hostSeqId, this.resubmitRemarks).subscribe({
      next: () => {
        this.isSubmitting = false;
        this.actionResult = 'resubmit';
        setTimeout(() => window.location.reload(), 1500);
      },
      error: () => {
        this.isSubmitting = false;
        this.errorMessage = 'Resubmit request failed. Please try again.';
      }
    });
  }

  openModal(id: string) {
    clearTimeout(this.closeTimer);
    this.pendingModal = id;
    document.body.style.overflow = 'hidden';
    this.openTimer = setTimeout(() => { this.activeModal = id; }, 16);
  }

  closeModal() {
    this.activeModal = null;
    this.actionResult = '';
    document.body.style.overflow = '';
    this.closeTimer = setTimeout(() => { this.pendingModal = null; }, 240);
  }

  onOverlayClick(event: MouseEvent) {
    if ((event.target as HTMLElement).classList.contains('modal-overlay')) {
      this.closeModal();
    }
  }

  downloadDoc(doc: any): void {
    const url = this.getDocUrl(doc);
    const fileName = this.getDocFileName(doc.DocPath || doc.FilePath || doc.FileUrl);
    if (!url) return;
    this.http.get(url, { responseType: 'blob' }).subscribe({
      next: (blob) => {
        const blobUrl = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = blobUrl;
        a.download = fileName;
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        URL.revokeObjectURL(blobUrl);
      },
      error: () => { window.open(url, '_blank'); }
    });
  }

  downloadAll() {
    this.docsData.forEach((doc: any, i: number) => {
      setTimeout(() => this.downloadDoc(doc), i * 300);
    });
  }

  downloadNda(): void {
    if (!this.ndaBlobUrl && !this.ndaDoc) return;
    const fileName = this.ndaFileName || 'NDA Agreement.pdf';
    if (this.ndaBlobUrl) {
      const a = document.createElement('a');
      a.href = this.ndaBlobUrl;
      a.download = fileName;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
    } else {
      const base = environment.apiURL.replace(/\/api\/vims$/i, '');
      const url = base + '/' + this.ndaDoc.replace(/\\/g, '/');
      this.http.get(url, { responseType: 'blob' }).subscribe({
        next: (blob) => {
          const blobUrl = URL.createObjectURL(blob);
          const a = document.createElement('a');
          a.href = blobUrl;
          a.download = fileName;
          document.body.appendChild(a);
          a.click();
          document.body.removeChild(a);
          URL.revokeObjectURL(blobUrl);
        },
        error: () => { window.open(url, '_blank'); }
      });
    }
  }

  getInitials(name: string): string {
    if (!name) return '?';
    return name.trim().split(/\s+/).map((w: string) => w[0]).join('').toUpperCase().slice(0, 2);
  }

  getStepStatusKey(step: any): 'approved' | 'progress' | 'pending' | 'rejected' {
    if (this.isCancelled) return 'rejected';
    // Table5 fields: ApprovedBy (name), ApprovedOn (date)
    if (step.ApprovedBy && step.ApprovedOn) return 'approved';
    if (step.ApprovedBy && !step.ApprovedOn) return 'progress';
    // Fallback for Table2 legacy fields
    const s = (step.ApprovalStatus || step.Status || step.Approval_Status || '').toLowerCase();
    if (s === 'approved' || s === 'a') return 'approved';
    if (s === 'in progress' || s === 'inprogress' || s === 'i') return 'progress';
    if (s === 'cancelled' || s === 'rejected') return 'rejected';
    return 'pending';
  }

  getStepClass(step: any): string {
    return 'step-circle ' + this.getStepStatusKey(step);
  }

  getStepPillClass(step: any): string {
    const key = this.getStepStatusKey(step);
    return 'step-pill pill-' + key;
  }

  getStepStatusLabel(step: any): string {
    const key = this.getStepStatusKey(step);
    if (key === 'approved') return 'Approved';
    if (key === 'progress') return 'In Progress';
    if (key === 'rejected') return 'Rejected';
    return 'Pending';
  }

  get isExpired(): boolean {
    return this.appointmentData?.IsExpired === 1 || this.appointmentData?.IsExpired === true;
  }

  get isCancelled(): boolean {
    return (this.appointmentData?.Approval_Status || '').toLowerCase() === 'cancelled';
  }

  get showApprove(): boolean {
    if (this.isExpired) return false;
    return this.appointmentData?.ShowApprove === true || this.appointmentData?.ShowApprove === 1;
  }

  get showReject(): boolean {
    if (this.isExpired) return false;
    return this.appointmentData?.ShowReject === true || this.appointmentData?.ShowReject === 1;
  }

  get showResubmit(): boolean {
    if (this.isExpired) return false;
    return this.appointmentData?.ShowResubmitbtn === true || this.appointmentData?.ShowResubmitbtn === 1;
  }

  getImageUrl(path: string): string {
    if (!path) return '';
    const base = environment.apiURL.replace(/(?:\/app)?\/api\/vims$/i, '');
    return base + '/fs/' + path.replace(/\\/g, '/');
  }

  private formatUDFDisplayValue(val: any): string {
    if (val === null || val === undefined) return '';
    const s = String(val);
    // ISO date: 2026-04-29T18:30:00.000Z or 2026-04-29
    if (/^\d{4}-\d{2}-\d{2}(T.*)?$/.test(s)) {
      const d = new Date(s);
      if (!isNaN(d.getTime())) {
        return String(d.getUTCDate()).padStart(2,'0') + '/' +
               String(d.getUTCMonth()+1).padStart(2,'0') + '/' +
               d.getUTCFullYear();
      }
    }
    // JS date string: Mon Apr 20 2026 ...
    if (/^[A-Z][a-z]{2}\s[A-Z][a-z]{2}\s\d{1,2}\s\d{4}/.test(s)) {
      const d = new Date(s);
      if (!isNaN(d.getTime())) {
        return String(d.getDate()).padStart(2,'0') + '/' +
               String(d.getMonth()+1).padStart(2,'0') + '/' +
               d.getFullYear();
      }
    }
    return s;
  }

  get visitorUdfFields(): { label: string; value: string }[] {
    if (!this.appointmentData) return [];
    const fields: { label: string; value: string }[] = [];
    for (let i = 1; i <= 10; i++) {
      const val = this.appointmentData['VUDF' + i];
      if (val !== null && val !== undefined && val !== '') {
        const label = this.udfCaptionMap['VUDF' + i] || `Visitor UDF ${i}`;
        fields.push({ label, value: this.formatUDFDisplayValue(val) });
      }
    }
    return fields;
  }

  get appointmentUdfFields(): { label: string; value: string }[] {
    if (!this.appointmentData) return [];
    const fields: { label: string; value: string }[] = [];
    for (let i = 1; i <= 10; i++) {
      const val = this.appointmentData['UDF' + i];
      if (val !== null && val !== undefined && val !== '') {
        const label = this.udfCaptionMap['AUDF' + i] || `Appointment UDF ${i}`;
        fields.push({ label, value: this.formatUDFDisplayValue(val) });
      }
    }
    return fields;
  }

  get approvalProgressWidth(): string {
    if (!this.approvalSteps.length) return '0%';
    const total = this.approvalSteps.length;
    const approvedCount = this.approvalSteps.filter(s => this.getStepStatusKey(s) === 'approved').length;
    const progressCount = this.approvalSteps.filter(s => this.getStepStatusKey(s) === 'progress').length;
    const effectiveDone = approvedCount + (progressCount > 0 ? 0.5 : 0);
    // Track spans (N-1) connections between circles; subtract 1 so all-approved = 100%
    const pct = Math.min(Math.round(((effectiveDone - 1) / (total - 1 || 1)) * 100), 100);
    return Math.max(pct, 0) + '%';
  }

  @HostListener('document:keydown.escape')
  onEscapeKey() {
    if (this.activeModal) this.closeModal();
  }
}
