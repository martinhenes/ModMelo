/*
 * This file is part of libsidplayfp, a SID player engine.
 *
 * Copyright 2011-2013 Leandro Nini <drfiemost@users.sourceforge.net>
 * Copyright 2007-2010 Antti Lankila
 * Copyright 2001 Simon White
 *
 * This program is free software; you can redistribute it and/or modify
 * it under the terms of the GNU General Public License as published by
 * the Free Software Foundation; either version 2 of the License, or
 * (at your option) any later version.
 *
 * This program is distributed in the hope that it will be useful,
 * but WITHOUT ANY WARRANTY; without even the implied warranty of
 * MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the
 * GNU General Public License for more details.
 *
 * You should have received a copy of the GNU General Public License
 * along with this program; if not, write to the Free Software
 * Foundation, Inc., 51 Franklin Street, Fifth Floor, Boston, MA  02110-1301, USA.
 */

// Ported to the libsidplayfp 3.x builder interface for ModMelo (from libsidplayfp 2.9.0).

#ifndef RESID_H
#define RESID_H

#include "sidplayfp/sidbuilder.h"
#include "sidplayfp/siddefs.h"

/**
 * ReSID Builder Class: the classic reSID 1.0 (Dag Lem, as kept in VICE)
 */
class SID_EXTERN ReSIDBuilder : public sidbuilder
{
private:
    double m_bias = 0.0;

protected:
    libsidplayfp::sidemu* create() override;

public:
    ReSIDBuilder(const char * const name) :
        sidbuilder(name) {}
    ~ReSIDBuilder() override;

    const char *getCredits() const override;

    /**
     * 6581 filter bias in millivolts, about -500 (darker) to 500 (brighter).
     * Applies to the running SIDs and the ones created later.
     */
    void bias(double dac_bias);
};

#endif // RESID_H
