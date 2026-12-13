'use client';

import type { DocumentUploadResponse } from '@virallens/shared';
import { AlertCircle, FileUp, Loader2, Upload, X } from 'lucide-react';
import * as React from 'react';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Progress } from '@/components/ui/progress';
import { ApiClientError } from '@/lib/api-client';
import {
  deriveTitleFromFilename,
  formatFileSize,
  validatePdfUploadInput,
  type PdfUploadValidationErrors,
} from '@/lib/document-validation';
import { uploadDocument, uploadDocumentVersion } from '@/lib/documents-client';

export interface DocumentUploadFormProps {
  targetDocument?: { id: string; title: string } | null;
  onSuccess: (response: DocumentUploadResponse) => void;
  onCancel?: () => void;
  uploadDocumentFn?: typeof uploadDocument;
  uploadVersionFn?: typeof uploadDocumentVersion;
}

export function DocumentUploadForm({
  targetDocument = null,
  onSuccess,
  onCancel,
  uploadDocumentFn = uploadDocument,
  uploadVersionFn = uploadDocumentVersion,
}: DocumentUploadFormProps) {
  const isNewVersion = Boolean(targetDocument);
  const [title, setTitle] = React.useState('');
  const [selectedFile, setSelectedFile] = React.useState<File | null>(null);
  const [fieldErrors, setFieldErrors] = React.useState<PdfUploadValidationErrors>({});
  const [serverError, setServerError] = React.useState<string | null>(null);
  const [isUploading, setIsUploading] = React.useState(false);
  const [uploadProgress, setUploadProgress] = React.useState(0);
  const fileInputRef = React.useRef<HTMLInputElement | null>(null);

  const titleInputId = React.useId();
  const fileInputId = React.useId();

  function handleFileChange(event: React.ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0] ?? null;
    setSelectedFile(file);
    setFieldErrors((prev) => ({ ...prev, file: undefined }));
    setServerError(null);

    if (file && !isNewVersion && !title.trim()) {
      setTitle(deriveTitleFromFilename(file.name));
      setFieldErrors((prev) => ({ ...prev, title: undefined }));
    }
  }

  async function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setServerError(null);

    const validation = validatePdfUploadInput({
      file: selectedFile,
      title,
      requireTitle: !isNewVersion,
    });

    if (!validation.ok) {
      setFieldErrors(validation.errors);
      return;
    }

    setFieldErrors({});
    setIsUploading(true);
    setUploadProgress(0);

    try {
      const result = targetDocument
        ? await uploadVersionFn({
            documentId: targetDocument.id,
            file: validation.file,
            onProgress: setUploadProgress,
          })
        : await uploadDocumentFn({
            file: validation.file,
            title: validation.title,
            onProgress: setUploadProgress,
          });

      setSelectedFile(null);
      setTitle('');
      setUploadProgress(0);
      if (fileInputRef.current) {
        fileInputRef.current.value = '';
      }
      onSuccess(result);
    } catch (error) {
      if (error instanceof ApiClientError) {
        setServerError(error.message);
      } else {
        setServerError('Unable to upload document. Please try again.');
      }
    } finally {
      setIsUploading(false);
    }
  }

  return (
    <Card data-testid="document-upload-form">
      <CardHeader className="flex flex-row items-start justify-between gap-4">
        <div className="space-y-1">
          <CardTitle className="flex items-center gap-2 text-base">
            <FileUp className="size-4 text-primary" aria-hidden="true" />
            <span>
              {targetDocument
                ? `Upload new version for "${targetDocument.title}"`
                : 'Upload document'}
            </span>
          </CardTitle>
          <CardDescription>
            {targetDocument
              ? 'Add a new file version. If processing fails, your current completed version remains active.'
              : 'PDF, TXT, DOC, and DOCX files up to 50 MB are supported. Text extraction and indexing start automatically.'}
          </CardDescription>
        </div>
        {onCancel && (
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            onClick={onCancel}
            disabled={isUploading}
            aria-label="Close upload form"
          >
            <X aria-hidden="true" />
          </Button>
        )}
      </CardHeader>

      <CardContent>
        <form onSubmit={handleSubmit} className="space-y-4" noValidate>
          {serverError && (
            <Alert variant="destructive">
              <AlertCircle aria-hidden="true" />
              <AlertTitle>Upload failed</AlertTitle>
              <AlertDescription>{serverError}</AlertDescription>
            </Alert>
          )}

          {!isNewVersion && (
            <div className="space-y-1.5">
              <Label htmlFor={titleInputId}>Document title</Label>
              <Input
                id={titleInputId}
                type="text"
                value={title}
                onChange={(e) => {
                  setTitle(e.target.value);
                  if (fieldErrors.title) {
                    setFieldErrors((prev) => ({ ...prev, title: undefined }));
                  }
                }}
                placeholder="e.g., Q4 Architecture Specification"
                disabled={isUploading}
                aria-invalid={Boolean(fieldErrors.title)}
                aria-describedby={fieldErrors.title ? `${titleInputId}-error` : undefined}
              />
              {fieldErrors.title && (
                <p id={`${titleInputId}-error`} className="text-xs text-destructive">
                  {fieldErrors.title}
                </p>
              )}
            </div>
          )}

          <div className="space-y-1.5">
            <Label htmlFor={fileInputId}>Document file (PDF, TXT, DOC, DOCX)</Label>
            <Input
              ref={fileInputRef}
              id={fileInputId}
              type="file"
              accept=".pdf,.txt,.doc,.docx,application/pdf,text/plain,application/msword,application/vnd.openxmlformats-officedocument.wordprocessingml.document"
              onChange={handleFileChange}
              disabled={isUploading}
              aria-invalid={Boolean(fieldErrors.file)}
              aria-describedby={fieldErrors.file ? `${fileInputId}-error` : undefined}
            />
            {selectedFile && !fieldErrors.file && (
              <p className="text-xs text-muted-foreground" data-testid="selected-file-info">
                Selected: <span className="font-medium text-foreground">{selectedFile.name}</span> (
                {formatFileSize(selectedFile.size)})
              </p>
            )}
            {fieldErrors.file && (
              <p id={`${fileInputId}-error`} className="text-xs text-destructive">
                {fieldErrors.file}
              </p>
            )}
          </div>

          {isUploading && (
            <div
              className="space-y-1.5"
              role="status"
              aria-live="polite"
              data-testid="upload-progress"
            >
              <div className="flex items-center justify-between text-xs text-muted-foreground">
                <span className="flex items-center gap-1.5">
                  <Loader2 className="size-3.5 animate-spin" aria-hidden="true" />
                  <span>Uploading document...</span>
                </span>
                <span>{uploadProgress}%</span>
              </div>
              <Progress value={uploadProgress} />
            </div>
          )}

          <div className="flex items-center justify-end gap-2">
            {onCancel && (
              <Button type="button" variant="outline" onClick={onCancel} disabled={isUploading}>
                Cancel
              </Button>
            )}
            <Button
              type="submit"
              disabled={isUploading}
              aria-busy={isUploading}
              data-testid="submit-upload-button"
            >
              {isUploading ? (
                <>
                  <Loader2 className="animate-spin" aria-hidden="true" />
                  <span>Uploading...</span>
                </>
              ) : (
                <>
                  <Upload aria-hidden="true" />
                  <span>{isNewVersion ? 'Upload version' : 'Upload document'}</span>
                </>
              )}
            </Button>
          </div>
        </form>
      </CardContent>
    </Card>
  );
}
