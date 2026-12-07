/*
 * This file is part of libsidplayfp, a SID player engine.
 *
 * Copyright 2011-2024 Leandro Nini <drfiemost@users.sourceforge.net>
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

#include "resid.h"

#include <new>

#include "resid-emu.h"

ReSIDBuilder::~ReSIDBuilder()
{   // Remove all SID emulations
    remove();
}

libsidplayfp::sidemu* ReSIDBuilder::create()
{
    try
    {
        auto sid = new libsidplayfp::ReSID(this);
        sid->bias(m_bias);
        return sid;
    }
    catch (std::bad_alloc const &)
    {
        m_errorBuffer.assign(name()).append(" ERROR: Unable to create ReSID object");
        return nullptr;
    }
}

void ReSIDBuilder::bias(double dac_bias)
{
    m_bias = dac_bias;
    for (libsidplayfp::sidemu* e: sidobjs)
        static_cast<libsidplayfp::ReSID*>(e)->bias(dac_bias);
}

const char *ReSIDBuilder::getCredits() const
{
    return libsidplayfp::ReSID::getCredits();
}
