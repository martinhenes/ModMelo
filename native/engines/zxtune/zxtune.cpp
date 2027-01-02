/* ZX Spectrum tracker modules (Pro Tracker 1 and 2, Sound Tracker, Sound Tracker Pro, ASC Sound
   Master, SQ Tracker, Pro Sound Creator, Fast Tracker, Global Tracker): ZXTune (Vitamin/CAIG,
   LGPL-3.0) reads the module and plays it into AY registers, one set for each frame. The sound
   is made from those frames by ayreg_engine.c, as for the register dumps. */
#include <cstdint>
#include <cstdlib>
#include <cstring>
#include <vector>

#include "binary/container_factories.h"
#include "core/core_parameters.h"
#include "module/attributes.h"
#include "module/players/aym/all.h"
#include "module/players/aym/aym_factory.h"
#include "module/players/aym/freq_tables.h"
#include "module/players/tracking.h"
#include "parameters/container.h"

#include "make_ptr.h"

#include "zxtune.h"

using namespace Module;

namespace {

struct Format {
  const char *exts;   /* of the files it is usually found in */
  const char *name;
  AYM::ChiptuneCreator create;
};

/* Tried by extension first, then the rest; the strict ones come before those that accept more */
const Format FORMATS[] = {
  { " pt2 ", "Pro Tracker 2", &AYM::CreateProTracker2Chiptune },
  { " pt1 ", "Pro Tracker 1", &AYM::CreateProTracker1Chiptune },
  { " stp stp2 ", "Sound Tracker Pro", &AYM::CreateSoundTrackerProChiptune },
  { " stc ", "Sound Tracker (compiled)", &AYM::CreateSoundTrackerCompiledChiptune },
  { " st3 st13 ", "Sound Tracker 3", &AYM::CreateSoundTracker3Chiptune },
  { " st1 st11 ", "Sound Tracker", &AYM::CreateSoundTrackerChiptune },
  { " asc ", "ASC Sound Master", &AYM::CreateASCSoundMasterChiptune },
  { " as0 asc ", "ASC Sound Master 0", &AYM::CreateASCSoundMaster0Chiptune },
  { " sqt ", "SQ Tracker", &AYM::CreateSQTrackerChiptune },
  { " psc ", "Pro Sound Creator", &AYM::CreateProSoundCreatorChiptune },
  { " ftc ", "Fast Tracker", &AYM::CreateFastTrackerChiptune },
  { " gtr ", "Global Tracker", &AYM::CreateGlobalTrackerChiptune },
};

/* The note table the module was written for */
class Notes : public AYM::TrackParameters {
public:
  explicit Notes(Parameters::Accessor::Ptr props) : props(std::move(props)) {}
  uint_t Version() const override { return 1; }
  void FreqTable(AYM::FrequencyTable &table) const override {
    using Parameters::ZXTune::Core::AYM::TABLE;
    if (const auto name = props->FindString(TABLE)) {
      table = AYM::GetFreqTable(*name);
    } else if (const auto data = props->FindData(TABLE); data && data->Size() == sizeof table) {
      std::memcpy(table.data(), data->Start(), sizeof table);
    } else {
      table = AYM::GetFreqTable(AYM::TABLE_SOUNDTRACKER);
    }
  }

private:
  const Parameters::Accessor::Ptr props;
};

void text(const Parameters::Accessor &props, StringView key, char *out, int cap) {
  const auto v = props.FindString(key);
  size_t n = v ? v->size() : 0;
  if (n > size_t(cap - 1)) {
    n = cap - 1;
    while (n && (uint8_t((*v)[n]) & 0xc0) == 0x80) n--;   /* not through the middle of a letter */
  }
  if (n) std::memcpy(out, v->data(), n);
  out[n] = 0;
}

bool play(const Format &f, const Binary::Container &data, zx_song *s) {
  const auto props = Parameters::Container::Create();
  const auto tune = f.create(data, props);
  if (!tune) return false;
  const auto step = tune->GetFrameDuration();
  const auto track = tune->FindTrackModel();
  if (!track || !step.Get()) return false;
  const auto it = tune->CreateDataIterator(MakePtr<Notes>(props));
  using Reg = Devices::AYM::Registers;
  uint8_t regs[13] = {};
  regs[Reg::MIXER] = 0x3f;
  std::vector<uint8_t> out;
  int n = 0;
  /* once through the song: LoopCount goes up when it starts again */
  for (; !it->GetState().LoopCount; it->NextFrame(), n++) {
    if (n >= ZX_MAX_FRAMES) return false;
    const auto d = it->GetData();
    for (int r = 0; r < 13; r++)
      if (d.Has(Reg::Index(r))) regs[r] = d[Reg::Index(r)];
    out.insert(out.end(), regs, regs + 13);
    out.push_back(d.Has(Reg::ENV) ? d[Reg::ENV] & 15 : 255);
  }
  if (!n) return false;
  s->frames = static_cast<uint8_t *>(std::malloc(out.size()));
  if (!s->frames) return false;
  std::memcpy(s->frames, out.data(), out.size());
  s->n_frames = n;
  s->hz = 1000000.0 / double(step.Get());
  const auto info = CreateTrackInfo(step, *track);
  const int again = int(double(info.LoopDuration.Get()) * s->hz / 1000 + 0.5);
  s->loop = again > 0 && again < n ? n - again : 0;
  s->format = f.name;
  text(*props, ATTR_TITLE, s->title, sizeof s->title);
  text(*props, ATTR_AUTHOR, s->artist, sizeof s->artist);
  text(*props, ATTR_PROGRAM, s->tracker, sizeof s->tracker);
  text(*props, ATTR_COMMENT, s->comment, sizeof s->comment);
  return true;
}

}  // namespace

int zx_load(const uint8_t *d, int size, const char *ext, zx_song *s) {
  std::memset(s, 0, sizeof *s);
  if (size <= 0) return -1;
  char key[16] = " ";
  std::strncat(key, ext ? ext : "", 12);
  std::strcat(key, " ");
  const auto data = Binary::CreateContainer(Binary::View(d, size_t(size)));
  for (int pass = 0; pass < 2; pass++) {
    for (const auto &f : FORMATS) {
      if ((std::strstr(f.exts, key) != nullptr) != (pass == 0)) continue;
      try {
        if (play(f, *data, s)) return 0;
      } catch (...) {
        /* a broken module: not this format */
      }
    }
  }
  return -1;
}
