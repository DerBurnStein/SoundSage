-- CreateTable
CREATE TABLE "track_aliases" (
    "alias" TEXT NOT NULL,
    "trackId" TEXT,
    "checkedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "track_aliases_pkey" PRIMARY KEY ("alias")
);

-- CreateIndex
CREATE INDEX "track_aliases_trackId_idx" ON "track_aliases"("trackId");
